import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { configuredOwnerId } from "@/lib/platform-owner";
import ActionForm from "../ActionForm";
import { ownerLogin } from "../actions";

export const metadata: Metadata = { title: "Owner log in", robots: { index: false } };
export const dynamic = "force-dynamic";

export default function Page() {
  if (!configuredOwnerId()) notFound();
  return (
    <main className="mx-auto max-w-md space-y-5 px-4 py-12">
      <Link href="/" className="font-semibold text-brand-700">AssetTap</Link>
      <h1 className="text-2xl font-bold">Owner log in</h1>
      <ActionForm action={ownerLogin} button="Log in" className="card space-y-4">
        <label className="label">Email
          <input className="field" name="email" type="email" autoComplete="email" required />
        </label>
        <label className="label">Password
          <input className="field" name="password" type="password" autoComplete="current-password" required />
        </label>
      </ActionForm>
      <Link href="/login" className="underline">Manager log in</Link>
    </main>
  );
}
