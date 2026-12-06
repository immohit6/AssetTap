import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MfaPanel } from "@/components/MfaPanel";
import { createClient } from "@/lib/supabase/server";
import { logoutAction } from "../auth-actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Second step", robots: { index: false } };

export default async function Page() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal2") redirect("/manage");
  const mode = aal?.nextLevel === "aal2" ? "challenge" : "enrol";
  return (
    <main id="main" className="mx-auto max-w-sm px-4 py-12">
      <p className="mb-6 text-center"><Link href="/" className="text-xl font-bold text-brand-700">AssetTap</Link></p>
      <h1 className="mb-4 text-center text-2xl font-bold">{mode === "challenge" ? "Enter your code" : "Set up two-step sign-in"}</h1>
      <MfaPanel mode={mode} />
      <form action={logoutAction} className="mt-4 text-center"><button className="underline text-sm text-slate-700">Log out</button></form>
      {mode === "challenge" && <p className="mt-4 text-center text-sm text-slate-600">Lost your phone? Contact AssetTap support to reset your second step.</p>}
    </main>
  );
}
