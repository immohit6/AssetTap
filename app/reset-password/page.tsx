import { AccountFrame } from "@/components/AccountFrame";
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
    <AccountFrame title="Choose a new password">
      {data.user ? <ResetPasswordForm /> : (
        <div className="card space-y-3">
          <p>This reset link has expired or was already used.</p>
          <p><Link className="btn btn-primary" href="/forgot-password">Send a new link</Link></p>
        </div>
      )}
    </AccountFrame>
  );
}
