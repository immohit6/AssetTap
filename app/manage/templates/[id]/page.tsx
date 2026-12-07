import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { answersFromQuery, TemplateDetailView, type TemplateDetail } from "@/components/forms/TemplatePages";
import { getManagerContext } from "@/lib/auth";
import { asDefinition } from "@/lib/forms";
import { uuidSchema } from "@/lib/validators";
import { Notice } from "@/app/platform/(console)/Notice";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Template" };

export default async function TemplatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!uuidSchema.safeParse(id).success) notFound();
  const { supabase } = await getManagerContext();
  const { data, error } = await supabase.rpc("form_template_get", { p_template: id });
  if (error || !data) notFound();
  const t = data as TemplateDetail;
  const shown = t.versions.find((v) => v.status === "draft") ?? t.versions.find((v) => v.status === "published");
  const def = asDefinition(shown?.definition);
  const previewed = Object.keys(sp).some((k) => k.startsWith("a_")) || sp.try === "1";
  let problem: string | null = null;
  if (previewed && shown) {
    const r = await supabase.rpc("form_template_preview", { p_template: id, p_version: shown.version, p_answers: answersFromQuery(def, sp) });
    problem = r.error ? "The answers could not be checked. Please try again." : ((r.data as { problem: string | null }).problem);
  }
  return (
    <>
      <PageHeader title={t.name} intro="Build the fields, try them, then publish." />
      <Notice ok={typeof sp.ok === "string" ? sp.ok : undefined} error={typeof sp.error === "string" ? sp.error : undefined} />
      {t.global && !t.can_edit && <Alert tone="info" className="mb-4">This is a starter template. Copy it to your facility from the list to change it.</Alert>}
      <TemplateDetailView where="manage" t={t} answers={Object.fromEntries(Object.entries(sp).filter(([k, v]) => k.startsWith("a_") && v !== undefined)) as Record<string, string | string[]>} problem={problem} previewed={previewed} />
    </>
  );
}
