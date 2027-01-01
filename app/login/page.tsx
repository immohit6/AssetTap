import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import { AuthForm } from "@/components/AuthForm";
import { Alert } from "@/components/ui";
import { loginAction } from "../auth-actions";

export const metadata: Metadata = { title: "Manager log in" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  return (
    <AccountFrame title="Manager log in">
      {q.link === "expired" && <Alert tone="warning" className="mb-4">That link has expired or was already used. Log in, or ask for a new link.</Alert>}
      <AuthForm mode="login" action={loginAction} />
    </AccountFrame>
  );
}
