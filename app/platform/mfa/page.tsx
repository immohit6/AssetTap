import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MfaPanel } from "@/components/MfaPanel";
import { logoutAction } from "@/app/auth-actions";
import { getPlatformMe } from "@/lib/platform";
import { safePlatformNext } from "@/lib/safe-next";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Operator code", robots: { index: false, follow: false } };


/** Mandatory for platform staff: set up the authenticator if there is none, otherwise enter the code. `reauth=1` asks again for a fresh code. */
export default async function PlatformMfaPage({ searchParams }: { searchParams: Promise<{ reauth?: string; next?: string }> }) {
  const q = await searchParams;
  const { user, me } = await getPlatformMe();
  if (!user) redirect("/platform/login");
  if (!me?.listed) notFound();
  const next = safePlatformNext(q.next, me.role === "owner" ? "/platform" : "/platform/customers");
  const reauth = q.reauth === "1";
  if (me.staff && !reauth) redirect(next);
  const mode = me.has_factor ? "challenge" : "mandatory";
  return (
    <AccountFrame title={reauth ? "Confirm it's you" : mode === "challenge" ? "Enter your code" : "Set up your authenticator"} privateConsole>
      <MfaPanel mode={mode} next={next} prompt={reauth ? "This action needs a fresh code. Enter the 6-digit code from your authenticator app." : undefined} />
      <p className="mt-4 text-center text-sm text-slate-600">Lost your authenticator? Platform staff accounts are recovered only through the platform recovery procedure (another platform owner verifies you). Contact the platform owner.</p>
      <form action={logoutAction} className="mt-4 text-center"><button className="text-sm underline">Log out</button></form>
    </AccountFrame>
  );
}
