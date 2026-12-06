import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "@/components/PasswordForms";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Choose a new password", robots: { index: false } };

export default async function Page() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return (
    <main id="main" className="mx-auto max-w-sm px-4 py-12">
      <p className="mb-6 text-center"><Link href="/" className="text-xl font-bold text-brand-700">AssetTap</Link></p>
      <h1 className="mb-4 text-center text-2xl font-bold">Choose a new password</h1>
      {data.user ? <ResetPasswordForm /> : (
        <div className="card space-y-3">
          <p>This reset link has expired or was already used.</p>
          <p><Link className="btn btn-primary" href="/forgot-password">Send a new link</Link></p>
        </div>
      )}
    </main>
  );
}
