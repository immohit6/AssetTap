import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "@/components/AuthForm";
import { Alert } from "@/components/ui";
import { loginAction } from "../auth-actions";

export const metadata: Metadata = { title: "Manager log in" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  return (
    <main id="main" className="mx-auto max-w-sm px-4 py-12">
      <p className="mb-6 text-center"><Link href="/" className="text-xl font-bold text-brand-700">AssetTap</Link></p>
      <h1 className="mb-4 text-center text-2xl font-bold">Manager log in</h1>
      {q.link === "expired" && <Alert tone="warning" className="mb-4">That link has expired or was already used. Log in, or ask for a new link.</Alert>}
      <AuthForm mode="login" action={loginAction} />
    </main>
  );
}
