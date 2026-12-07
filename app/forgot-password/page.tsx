import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/components/PasswordForms";

export const metadata: Metadata = { title: "Reset your password", robots: { index: false } };

export default function Page() {
  return (
    <main id="main" className="mx-auto max-w-sm px-4 py-12">
      <p className="mb-6 text-center"><Link href="/" className="text-xl font-bold text-brand-700">AssetTap</Link></p>
      <h1 className="mb-2 text-center text-2xl font-bold">Reset your password</h1>
      <p className="mb-4 text-center text-slate-700">Enter the email you use for AssetTap and we&apos;ll send you a link.</p>
      <ForgotPasswordForm />
    </main>
  );
}
