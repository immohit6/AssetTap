import type { Metadata } from "next";
import { KioskFlow } from "@/components/KioskFlow";
import { currentKiosk } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shared tablet", robots: { index: false, follow: false } };

export default async function KioskPage() {
  const kiosk = await currentKiosk().catch(() => ({ ok: false as const, message: "Something went wrong. Please try again." }));
  if (!kiosk.ok || !kiosk.facility_name) {
    return (
      <main id="main" className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">This tablet isn&apos;t set up</h1>
        <p className="mt-3 text-slate-700">{kiosk.message}</p>
      </main>
    );
  }
  return (
    <main id="main">
      <KioskFlow facilityName={kiosk.facility_name} timezone={kiosk.timezone ?? "Australia/Melbourne"} badgeSignin={kiosk.badge_signin === true} />
    </main>
  );
}
