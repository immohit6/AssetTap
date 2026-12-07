import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { answersFromQuery, TemplateDetailView, type TemplateDetail } from "@/components/forms/TemplatePages";
import { asDefinition } from "@/lib/forms";
import { requirePlatform } from "@/lib/platform";
import { uuidSchema } from "@/lib/validators";
import { Notice } from "../../Notice";

export const metadata: Metadata = { title: "Starter template", robots: { index: false, follow: false } };

export default async function PlatformTemplatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!uuidSchema.safeParse(id).success) notFound();
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("form_template_get", { p_template: id });
  if (error || !data) notFound();
  const t = data as TemplateDetail;
  const shown = t.versions.find((v) => v.status === "draft") ?? t.versions.find((v) => v.status === "published");
  const def = asDefinition(shown?.definition);
  const previewed = Object.keys(sp).some((k) => k.startsWith("a_"));
  let problem: string | null = null;
  if (previewed && shown) {
    const r = await supabase.rpc("form_template_preview", { p_template: id, p_version: shown.version, p_answers: answersFromQuery(def, sp) });
    problem = r.error ? "The answers could not be checked. Please try again." : ((r.data as { problem: string | null }).problem);
  }
  return (
    <>
      <PageHeader title={t.name} intro="Starter template. Changes need a fresh authenticator code and are logged." />
      <Notice ok={typeof sp.ok === "string" ? sp.ok : undefined} error={typeof sp.error === "string" ? sp.error : undefined} />
      <TemplateDetailView where="platform" t={t} answers={Object.fromEntries(Object.entries(sp).filter(([k, v]) => k.startsWith("a_") && v !== undefined)) as Record<string, string | string[]>} problem={problem} previewed={previewed} />
    </>
  );
}
