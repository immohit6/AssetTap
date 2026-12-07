"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getJobsContext } from "@/lib/auth";
import { errorCodeFromDb, type ErrorCode, type OkCode } from "@/lib/flash";
import { uuidSchema } from "@/lib/validators";

// These use getJobsContext (not getManagerContext) because maintenance roles have no general manager access.
function backOk(path: string, code: OkCode): never { redirect(`${path}?ok=${code}`); }
function backError(path: string, code: ErrorCode): never { redirect(`${path}?error=${code}`); }
const LIST = "/manage/jobs";
const detail = (id: string) => `${LIST}/${id}`;

const createSchema = z.object({
  assetId: uuidSchema,
  kind: z.enum(["repair", "other"]),
  title: z.string().trim().min(1).max(80),
  detail: z.string().trim().max(200).optional(),
  priority: z.enum(["low", "normal", "urgent"]),
  assignee: uuidSchema.optional().catch(undefined),
});

export async function createJobAction(formData: FormData) {
  const parsed = createSchema.safeParse({
    assetId: formData.get("assetId"), kind: formData.get("kind"), title: formData.get("title"),
    detail: String(formData.get("detail") ?? "") || undefined, priority: formData.get("priority"),
    assignee: String(formData.get("assignee") ?? "") || undefined,
  });
  if (!parsed.success) backError(LIST, "job_invalid");
  const { supabase } = await getJobsContext();
  const d = parsed.data!;
  const { error } = await supabase.rpc("create_job", {
    p_asset_id: d.assetId, p_kind: d.kind, p_title: d.title, p_detail: d.detail ?? null, p_priority: d.priority, p_assignee: d.assignee ?? null,
  });
  if (error) backError(LIST, errorCodeFromDb(error.message));
  revalidatePath(LIST);
  backOk(LIST, "job_created");
}

export async function receiveJobAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("jobId"));
  if (!id.success) backError(LIST, "job_unavailable");
  const { supabase } = await getJobsContext();
  const { error } = await supabase.rpc("receive_job", { p_job_id: id.data! });
  if (error) backError(detail(id.data!), errorCodeFromDb(error.message));
  revalidatePath(LIST);
  backOk(detail(id.data!), "job_received");
}

export async function completeJobAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("jobId"));
  if (!id.success) backError(LIST, "job_unavailable");
  const back = detail(id.data!);
  const result = z.enum(["pass", "fail"]).safeParse(formData.get("result") ?? "pass");
  const count = z.coerce.number().int().min(0).max(20).safeParse(formData.get("count") ?? 0);
  if (!result.success || !count.success) backError(back, "checklist_incomplete");
  const ticks = Array.from({ length: count.data! }, (_, i) => formData.get(`tick${i}`) === "on");
  const { supabase } = await getJobsContext();
  const { error } = await supabase.rpc("complete_job", {
    p_job_id: id.data!, p_note: String(formData.get("note") ?? "").slice(0, 200) || null, p_result: result.data!, p_ticks: ticks,
  });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath(LIST);
  backOk(LIST, "job_completed");
}

export async function assignJobAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("jobId"));
  const user = uuidSchema.safeParse(formData.get("assignee"));
  if (!id.success) backError(LIST, "job_unavailable");
  if (!user.success) backError(detail(id.data!), "job_no_assignee");
  const { supabase } = await getJobsContext();
  const { error } = await supabase.rpc("assign_job", { p_job_id: id.data!, p_user: user.data! });
  if (error) backError(detail(id.data!), errorCodeFromDb(error.message));
  revalidatePath(LIST);
  backOk(detail(id.data!), "job_assigned");
}

export async function cancelJobAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("jobId"));
  if (!id.success) backError(LIST, "job_unavailable");
  const { supabase } = await getJobsContext();
  const { error } = await supabase.rpc("cancel_job", { p_job_id: id.data!, p_note: String(formData.get("note") ?? "").slice(0, 200) || null });
  if (error) backError(detail(id.data!), errorCodeFromDb(error.message));
  revalidatePath(LIST);
  backOk(LIST, "job_cancelled");
}

export interface JobNotice { id: string; kind: string; title: string; priority: string; asset_name: string; short_code: string; created_at: string }
export interface JobNotices { unactioned: number; notices: JobNotice[] }

/** Polled by the pop-up notifier. Only jobs this person can work on; empty for anyone else. Never throws. */
export async function getJobNoticesAction(): Promise<JobNotices> {
  try {
    const { supabase, facility } = await getJobsContext();
    const { data, error } = await supabase.rpc("my_job_notices", { p_facility: facility.id });
    if (error || !data) return { unactioned: 0, notices: [] };
    return data as unknown as JobNotices;
  } catch {
    return { unactioned: 0, notices: [] };
  }
}

/** Hides one pop-up for the current person. The job itself is unchanged and stays highlighted until actioned. */
export async function dismissJobNoticeAction(jobId: string): Promise<void> {
  const id = uuidSchema.safeParse(jobId);
  if (!id.success) return;
  const { supabase } = await getJobsContext();
  await supabase.rpc("dismiss_job_notice", { p_job: id.data });
}
