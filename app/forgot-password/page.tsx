import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/PasswordForms";

export const metadata: Metadata = { title: "Reset your password", robots: { index: false } };

export default function Page() {
  return (
    <AccountFrame title="Reset your password">
      <p className="mb-4 text-center text-slate-700">Enter the email you use for Asset Tap and we&apos;ll send you a link.</p>
      <ForgotPasswordForm />
    </AccountFrame>
  );
}
