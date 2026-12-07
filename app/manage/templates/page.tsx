import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { TemplateList, type TemplateRow } from "@/components/forms/TemplatePages";
import { getManagerContext } from "@/lib/auth";
import { Notice } from "@/app/platform/(console)/Notice";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Forms and templates" };

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can } = await getManagerContext();
  const [list, avail] = await Promise.all([
    supabase.rpc("form_templates_list", { p_facility: facility.id }),
    supabase.rpc("form_templates_available", { p_facility: facility.id }),
  ]);
  return (
    <>
      <PageHeader title="Forms and templates" intro={`Checklists and forms for ${facility.name}, built without code. Each time you publish a change it becomes a new version; anything already recorded keeps the version it used.`} />
      <Notice ok={sp.ok} error={sp.error} />
      {list.error ? <Alert tone="danger">The templates could not be loaded. Please refresh.</Alert> : (
        <TemplateList where="manage" facilityId={facility.id} rows={(list.data ?? []) as TemplateRow[]} canEdit={can("manage_templates")} available={avail.data === true} />
      )}
    </>
  );
}
