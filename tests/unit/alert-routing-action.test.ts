import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
const rpc = vi.fn();
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getManagerContext: async () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) }, facility: { id: "11111111-1111-4111-8111-111111111111" } }) }));

import { saveAlertRoutesAction } from "@/app/manage/actions";
import { PERSONAL_ALERT_KINDS } from "@/lib/notification-kinds";
import { errorMessage, okMessage } from "@/lib/flash";

const U1 = "aaaaaaaa-0000-4000-8000-000000000001", U2 = "aaaaaaaa-0000-4000-8000-000000000002";
const FAC = "11111111-1111-4111-8111-111111111111";
const form = (entries: [string, string][]) => { const f = new FormData(); for (const [k, v] of entries) f.append(k, v); return f; };
const run = async (entries: [string, string][]) => { try { await saveAlertRoutesAction(form(entries)); return "no redirect"; } catch (e) { return (e as Error).message.replace("REDIRECT:", ""); } };

beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: 1, error: null }); });

describe("who gets which alerts: saving", () => {
  it("saves every kind for the manager's own facility, with exactly the people ticked", async () => {
    const out = await run([["route_fault", U1], ["route_fault", U2], ["route_overdue", U1]]);
    expect(out).toMatch(/ok=routes_saved/);
    expect(rpc).toHaveBeenCalledTimes(PERSONAL_ALERT_KINDS.length);
    const byKind = Object.fromEntries(rpc.mock.calls.map((c) => [(c[1] as { p_kind: string }).p_kind, c[1] as { p_users: string[]; p_facility_id: string }]));
    expect(byKind.fault!.p_users).toEqual([U1, U2]);
    expect(byKind.overdue!.p_users).toEqual([U1]);
    expect(byKind.task!.p_users).toEqual([]);   // nobody ticked: back to the default, everyone who manages the facility
    for (const c of rpc.mock.calls) { expect(c[0]).toBe("set_alert_route"); expect((c[1] as { p_facility_id: string }).p_facility_id).toBe(FAC); }
  });
  it("the facility always comes from the signed-in manager, never from the form", async () => {
    await run([["facility", "99999999-9999-4999-8999-999999999999"], ["p_facility_id", "99999999-9999-4999-8999-999999999999"], ["route_fault", U1]]);
    for (const c of rpc.mock.calls) expect((c[1] as { p_facility_id: string }).p_facility_id).toBe(FAC);
  });
  it("only the known kinds are used, whatever else is sent", async () => {
    await run([["route_everything", U1], ["route_fault", U1], ["route_", U1]]);
    expect(rpc.mock.calls.map((c) => (c[1] as { p_kind: string }).p_kind).sort()).toEqual(PERSONAL_ALERT_KINDS.map((k) => k.kind).sort());
  });
  it("refuses anything that is not a person's id, or too many people, before saving anything", async () => {
    for (const bad of ["not-a-uuid", "", "1; drop table alert_routes", "aaaaaaaa-0000-4000-8000-00000000000g"]) {
      expect(await run([["route_fault", bad]]), bad).toMatch(/error=route_invalid/);
    }
    const many: [string, string][] = Array.from({ length: 26 }, (_, i) => ["route_fault", `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`]);
    expect(await run(many)).toMatch(/error=route_invalid/);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("shows a clear message when the database refuses, and never success", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Choose people who manage this facility" } });
    expect(await run([["route_fault", U1]])).toMatch(/error=route_invalid/);
    rpc.mockResolvedValue({ data: null, error: { message: "Not authorised" } });
    expect(await run([["route_fault", U1]])).toMatch(/error=no_access/);
    rpc.mockResolvedValue({ data: null, error: { message: "boom: relation alert_routes" } });
    const out = await run([]);
    expect(out).toMatch(/error=/); expect(out).not.toMatch(/ok=/); expect(out).not.toMatch(/alert_routes/);
  });
  it("stops at the first refusal instead of carrying on", async () => {
    rpc.mockResolvedValueOnce({ data: 1, error: null }).mockResolvedValue({ data: null, error: { message: "Not authorised" } });
    await run([]);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("the messages the manager sees exist and say what happened", () => {
    expect(okMessage("routes_saved")).toMatch(/chose/);
    expect(errorMessage("route_invalid")).toMatch(/manage this facility/);
  });
});
