import Link from "next/link";
import type { Metadata } from "next";
import { requirePlatformOwner } from "@/lib/platform-owner";
import { readSiteSettings } from "@/lib/site-settings";
import { adminClient } from "@/lib/supabase/admin";
import { logoutAction } from "../auth-actions";
import ActionForm from "./ActionForm";
import { addManager, removeManager, saveWebsite, updateFacility } from "./actions";

export const metadata: Metadata = { title: "AssetTap owner console", robots: { index: false } };
export const dynamic = "force-dynamic";

type Facility = {
  id: string;
  name: string;
  organization: string;
  timezone: string;
  overdue_hours: number;
  managers: { id: string; email: string | null; role: "owner" | "manager" }[];
};

const pageSize = 25;
const maxPage = Math.floor(2_147_483_647 / pageSize);

function FacilitySettings({ facility }: { facility: Facility }) {
  return (
    <details className="card">
      <summary className="cursor-pointer font-semibold">
        {facility.name}
        <span className="ml-2 text-sm font-normal text-slate-600">{facility.organization}</span>
      </summary>
      <div className="mt-4 grid gap-6 md:grid-cols-2">
        <ActionForm action={updateFacility} button="Save facility">
          <input type="hidden" name="facilityId" value={facility.id} />
          <h3 className="font-semibold">Facility settings</h3>
          <label className="label">Name
            <input className="field" name="name" defaultValue={facility.name} maxLength={120} required />
          </label>
          <label className="label">Time zone
            <input className="field" name="timezone" defaultValue={facility.timezone} required />
          </label>
          <label className="label">Overdue threshold in hours
            <input className="field" name="overdueHours" type="number" min={1} max={720} defaultValue={facility.overdue_hours} required />
          </label>
        </ActionForm>
        <div className="space-y-4">
          <h3 className="font-semibold">Organisation access</h3>
          {facility.managers.length === 0 && <p className="text-sm text-slate-600">No accounts are assigned.</p>}
          <ul className="divide-y divide-slate-200">
            {facility.managers.map((manager) => (
              <li key={manager.id} className="space-y-2 py-3">
                <p className="break-all font-medium">{manager.email ?? manager.id}</p>
                <p className="text-sm text-slate-600">{manager.role === "owner" ? "Organisation owner" : "Manager"}</p>
                {manager.role === "manager" && (
                  <details className="text-sm">
                    <summary className="cursor-pointer font-semibold text-red-700">Remove access</summary>
                    <ActionForm action={removeManager} button="Confirm removal" className="mt-2 space-y-2">
                      <input type="hidden" name="facilityId" value={facility.id} />
                      <input type="hidden" name="managerId" value={manager.id} />
                      <label className="flex items-start gap-2">
                        <input className="mt-1" type="checkbox" name="confirm" required />
                        Remove this manager’s access to the organisation.
                      </label>
                    </ActionForm>
                  </details>
                )}
              </li>
            ))}
          </ul>
          <ActionForm action={addManager} button="Grant manager access">
            <input type="hidden" name="facilityId" value={facility.id} />
            <label className="label">Email of a confirmed account
              <input className="field" type="email" name="email" required />
            </label>
            <p className="text-sm text-slate-600">Ask the manager to sign up and confirm their email before creating a facility.</p>
          </ActionForm>
        </div>
      </div>
    </details>
  );
}

export default async function Page({ searchParams }: {
  searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>;
}) {
  await requirePlatformOwner();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const pageNumber = typeof params.page === "string" ? Number(params.page) : 1;
  const page = Number.isSafeInteger(pageNumber) && pageNumber > 0 && pageNumber <= maxPage ? pageNumber : 1;
  const [settings, directory] = await Promise.all([
    readSiteSettings().catch(() => null),
    adminClient().rpc("platform_list_facilities", { p_search: query, p_offset: (page - 1) * pageSize }),
  ]);
  const facilities = (directory.data ?? []) as Facility[];
  const pageHref = (number: number) => `/admin?${new URLSearchParams({ q: query, page: String(number) })}#facilities`;

  return (
    <main className="mx-auto max-w-5xl space-y-9 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href="/" className="font-semibold text-brand-700">AssetTap website</Link>
          <h1 className="mt-2 text-3xl font-bold">Owner console</h1>
        </div>
        <form action={logoutAction}><button className="btn btn-secondary">Log out</button></form>
      </header>
      <nav className="flex flex-wrap gap-5 text-sm font-semibold" aria-label="Owner console">
        <a href="#website" className="underline">Website settings</a>
        <a href="#facilities" className="underline">Facilities and managers</a>
      </nav>

      <section id="website" className="space-y-3" aria-labelledby="website-title">
        <h2 id="website-title" className="text-xl font-bold">Website settings</h2>
        {settings ? <ActionForm action={saveWebsite} button="Save website settings" className="card space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="label">Homepage headline
              <input className="field" name="heroHeadline" defaultValue={settings.heroHeadline} maxLength={80} required />
            </label>
            <label className="label">Highlighted headline text
              <input className="field" name="heroAccent" defaultValue={settings.heroAccent} maxLength={40} required />
            </label>
          </div>
          <label className="label">Homepage introduction
            <textarea className="field" name="heroCopy" rows={3} defaultValue={settings.heroCopy} maxLength={450} required />
          </label>
          <label className="label">Founder story
            <textarea className="field" name="founderStory" rows={8} defaultValue={settings.founderStory} maxLength={3000} required />
          </label>
          <label className="label">Public contact email
            <input className="field" type="email" name="contactEmail" defaultValue={settings.contactEmail} maxLength={254} required />
          </label>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="label">Legacy monthly price (not used for subscription pricing)
              <input className="field" type="number" min={1} max={1000000} name="monthlyPrice" defaultValue={settings.monthlyPrice} readOnly required />
            </label>
            <label className="label">Legacy annual price (not used for subscription pricing)
              <input className="field" type="number" min={1} max={1000000} name="annualPrice" defaultValue={settings.annualPrice} readOnly required />
            </label>
          </div>
        </ActionForm> : <p role="alert">Website settings are unavailable. Check that the platform admin migration is applied.</p>}
      </section>

      <section id="facilities" className="space-y-3" aria-labelledby="facilities-title">
        <h2 id="facilities-title" className="text-xl font-bold">Facilities and managers</h2>
        <form action="/admin#facilities" className="flex flex-wrap items-end gap-3">
          <label className="label m-0">Search by facility or organisation
            <input className="field" name="q" type="search" defaultValue={query} maxLength={120} />
          </label>
          <button className="btn btn-secondary">Search</button>
        </form>
        {directory.error && <p role="alert">The facility directory is unavailable. Check that the platform admin migration is applied.</p>}
        {!directory.error && facilities.length === 0 && <p>No facilities found.</p>}
        {facilities.slice(0, pageSize).map((facility) => <FacilitySettings key={facility.id} facility={facility} />)}
        {(page > 1 || facilities.length > pageSize) && (
          <nav className="flex flex-wrap gap-4" aria-label="Facility results">
            {page > 1 && <Link className="underline" href={pageHref(page - 1)}>Previous page</Link>}
            {facilities.length > pageSize && <Link className="underline" href={pageHref(page + 1)}>Next page</Link>}
          </nav>
        )}
      </section>
    </main>
  );
}
