import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { TemplateList, type TemplateRow } from "@/components/forms/TemplatePages";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";

export const metadata: Metadata = { title: "Starter templates", robots: { index: false, follow: false } };

/** The starter set every facility can see. Platform owners only; every change needs a fresh authenticator code. */
export default async function PlatformTemplatesPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_form_templates_list");
  return (
    <>
      <PageHeader title="Starter templates" intro="Generic checklists and forms (never clinical) that every facility can see once published. Facilities copy one to make their own." />
      <Notice ok={sp.ok} error={sp.error} />
      {error ? <Alert tone="danger">Could not load templates. Please try again.</Alert> : <TemplateList where="platform" rows={((data ?? []) as TemplateRow[]).map((r) => ({ ...r, global: true }))} canEdit available />}
    </>
  );
}
