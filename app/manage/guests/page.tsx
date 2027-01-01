import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AddGuestForm, ConvertGuestForm, ExtendGuestForm, GuestEquipmentForm, GuestSetupCodeForm, ReauthoriseGuestForm, RevokeGuestForm, type AssetOption } from "@/components/GuestForms";
import { Alert, Badge, type Tone } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { GUEST_CATEGORY_LABEL, GUEST_STATUS_LABEL, type GuestCategory, type GuestStatus } from "@/lib/guests";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Guest staff" };

type Guest = {
  staff_id: string; name: string; category: GuestCategory; agency_name: string | null; employee_ref: string; credential_state: string;
  deactivated: boolean; status: GuestStatus; starts_at: string | null; expires_at: string | null; reason: string | null;
  authorised_by_email: string | null; revoked_at: string | null; revoke_reason: string | null; extended_count: number | null;
  allowed_categories: string[]; allowed_assets: { id: string; name: string; short_code: string }[]; periods_total: number;
  holding: { asset_id: string; name: string; short_code: string; checked_out_at: string }[];
};
const TONE: Record<string, Tone> = { active: "success", scheduled: "info", expired: "warning", revoked: "danger" };
const SECTIONS: { status: GuestStatus; title: string; empty: string }[] = [
  { status: "active", title: "Active now", empty: "No guests have access right now." },
  { status: "scheduled", title: "Scheduled", empty: "No guest access is scheduled." },
  { status: "expired", title: "Expired", empty: "No expired guest access." },
  { status: "revoked", title: "Revoked", empty: "No revoked guest access." },
];

export default async function GuestsPage() {
  const { supabase, can, facility } = await getManagerContext();
  if (!can("manage_guests")) redirect("/manage");
  const [{ data: guestData, error: guestError }, { data: assetData, error: assetError }] = await Promise.all([
    supabase.rpc("list_guests", { p_facility: facility.id }),
    supabase.from("assets").select("id, name, category").eq("facility_id", facility.id).neq("status", "retired").order("name").range(0, 999),
  ]);
  if (guestError || assetError) {
    return (
      <>
        <h1 className="mb-4 text-2xl font-bold">Guest staff</h1>
        <Alert tone="danger">We couldn’t load guest staff or equipment. Please refresh the page to try again.</Alert>
      </>
    );
  }
  const guests = (guestData ?? []) as Guest[];
  const assets: AssetOption[] = (assetData ?? []).map((a) => ({ id: a.id as string, name: a.name as string, category: (a.category as string | null) ?? null }));
  const categories = [...new Map(assets.filter((a) => a.category?.trim()).map((a) => [a.category!.trim().toLowerCase(), a.category!.trim()])).values()].sort();
  const tz = facility.timezone;
  const canConvert = can("manage_staff");
  const outstanding = guests.filter((g) => (g.status === "expired" || g.status === "revoked") && g.holding.length > 0);
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Guest staff</h1>
      <p className="mb-4 max-w-3xl text-slate-700">Give agency staff, temporary staff and new starters access to the equipment you choose. When their access ends, they can only return equipment they already hold.</p>
      {outstanding.length > 0 && (
        <section aria-labelledby="out" className="card mb-4 border-amber-500">
          <h2 id="out" className="font-semibold">Equipment still out after access ended</h2>
          <ul className="mt-1 list-disc pl-5">
            {outstanding.map((g) => <li key={g.staff_id}>{g.name} ({GUEST_STATUS_LABEL[g.status].toLowerCase()}) holds {g.holding.map((h) => h.name).join(", ")}</li>)}
          </ul>
          <p className="mt-1 text-sm text-slate-700">Nothing is returned automatically. They can still return it themselves, or return it for them from the Live board.</p>
        </section>
      )}
      <AddGuestForm categories={categories} assets={assets} tz={tz} />
      {SECTIONS.map((s) => {
        const rows = guests.filter((g) => g.status === s.status);
        return (
          <section key={s.status} aria-labelledby={`h-${s.status}`} className="mt-8">
            <h2 id={`h-${s.status}`} className="mb-3 text-xl font-semibold">{s.title} ({rows.length})</h2>
            {rows.length === 0 ? <p className="card text-slate-700">{s.empty}</p> : (
              <ul className="grid gap-3">
                {rows.map((g) => (
                  <li key={g.staff_id} className="card space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-lg font-semibold">{g.name}<span className="ml-2 font-mono text-sm font-normal text-slate-600">ID {g.employee_ref}</span></p>
                        <p className="mt-1 flex flex-wrap items-center gap-2">
                          <Badge tone={TONE[g.status] ?? "neutral"}>{GUEST_STATUS_LABEL[g.status]}</Badge>
                          <span className="text-slate-700">{GUEST_CATEGORY_LABEL[g.category]}{g.agency_name ? `, ${g.agency_name}` : ""}</span>
                          {g.credential_state !== "active" && <Badge tone="warning">PIN not set yet</Badge>}
                          {g.deactivated && <Badge tone="danger">Deactivated</Badge>}
                        </p>
                        {g.starts_at && g.expires_at && (
                          <p className="mt-1 text-slate-700">
                            {g.status === "scheduled" ? "Starts " : "From "}{formatInTimeZone(g.starts_at, tz)}. {g.status === "expired" ? "Expired " : "Expires "}<strong>{formatInTimeZone(g.expires_at, tz)}</strong>
                            {g.extended_count ? ` (extended ${g.extended_count}×)` : ""}
                          </p>
                        )}
                        {g.revoked_at && <p className="text-slate-700">Revoked {formatInTimeZone(g.revoked_at, tz)}{g.revoke_reason ? `: ${g.revoke_reason}` : ""}</p>}
                        <p className="mt-1 text-sm text-slate-700">
                          May use: {[...g.allowed_categories.map((c) => `all ${c}`), ...g.allowed_assets.map((a) => a.name)].join(", ") || "nothing"}
                          {g.authorised_by_email ? `. Authorised by ${g.authorised_by_email}` : ""}{g.reason ? `. ${g.reason}` : ""}
                        </p>
                        <p className={`mt-1 ${g.holding.length > 0 ? "font-medium text-amber-900" : "text-sm text-slate-700"}`}>
                          {g.holding.length > 0 ? `Holding: ${g.holding.map((h) => h.name).join(", ")}` : "Not holding any equipment"}
                        </p>
                      </div>
                      <Link className="btn btn-secondary min-h-10" href={`/manage/guests/${g.staff_id}`}>Activity and history</Link>
                    </div>
                    <div className="flex flex-wrap items-start gap-2">
                      {(g.status === "active" || g.status === "scheduled") && <ExtendGuestForm staffId={g.staff_id} tz={tz} />}
                      {(g.status === "active" || g.status === "scheduled") && <RevokeGuestForm staffId={g.staff_id} />}
                      {(g.status === "active" || g.status === "scheduled") && <GuestEquipmentForm staffId={g.staff_id} categories={categories} assets={assets} selectedCategories={g.allowed_categories} selectedAssets={g.allowed_assets.map((a) => a.id)} />}
                      {(g.status === "active" || g.status === "scheduled") && !g.deactivated && <GuestSetupCodeForm staffId={g.staff_id} employeeRef={g.employee_ref} />}
                      {(g.status === "expired" || g.status === "revoked") && !g.deactivated && <ReauthoriseGuestForm staffId={g.staff_id} categories={categories} assets={assets} tz={tz} />}
                      {canConvert && !g.deactivated && <ConvertGuestForm staffId={g.staff_id} />}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}
