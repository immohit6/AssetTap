import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MfaPanel, RecoveryRequest, type MfaMode } from "@/components/MfaPanel";
import { getAccount } from "@/lib/account";
import { logoutAction } from "../auth-actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Two-step sign-in", robots: { index: false } };

/**
 * Customer managers' second step. Modes:
 *  challenge: has an authenticator, this session has not used it yet (always required, the database enforces it too);
 *  mandatory: AssetTap reset the authenticator, so it must be set up again before anything else;
 *  intro:     first time, optional: "Set up now" or "Set up later";
 *  enrol:     chosen from Account settings.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const { user, state, aal } = await getAccount();
  if (!user) redirect("/login");
  if (state?.platform_staff_listed) redirect("/platform/mfa");
  const challenge = aal?.nextLevel === "aal2" && aal?.currentLevel !== "aal2";
  if (aal?.currentLevel === "aal2") redirect("/manage");
  let mode: MfaMode;
  if (challenge) mode = "challenge";
  else if (state?.reenrol_required) mode = "mandatory";
  else if (q.setup === "1") mode = "enrol";
  else if (!state?.has_factor && !state?.mfa_choice_made) mode = "intro";
  else redirect("/manage");
  const title = { challenge: "Enter your code", mandatory: "Set up two-step sign-in again", intro: "Extra security for your account", enrol: "Set up two-step sign-in" }[mode];
  return (
    <AccountFrame title={title}>
      {mode === "mandatory" && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-amber-900">Your authenticator was reset by Asset Tap. Set it up again to get back into your account.</p>}
      <MfaPanel mode={mode} next={mode === "enrol" ? "/manage/account/security" : "/manage"} />
      {mode === "challenge" && <RecoveryRequest />}
      <form action={logoutAction} className="mt-4 text-center"><button className="underline text-sm text-slate-700">Log out</button></form>
    </AccountFrame>
  );
}
