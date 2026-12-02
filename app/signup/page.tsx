import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "@/components/AuthForm";
import { signUpAction } from "../auth-actions";

export const metadata: Metadata = { title: "Create manager account" };

export default function Page() {
  return (
    <main id="main" className="mx-auto max-w-sm px-4 py-12">
      <p className="mb-6 text-center"><Link href="/" className="text-xl font-bold text-brand-700">AssetTap</Link></p>
      <h1 className="mb-4 text-center text-2xl font-bold">Create manager account</h1>
      <AuthForm mode="signup" action={signUpAction} />
    </main>
  );
}
