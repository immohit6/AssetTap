import type { Metadata } from "next";
import { AuthForm } from "@/components/AuthForm";
import { ManagerAuthFrame } from "@/components/ManagerAuthFrame";
import { signUpAction } from "../auth-actions";

export const metadata: Metadata = { title: "Create manager account" };

export default function Page() {
  return (
    <ManagerAuthFrame title="Create manager account">
      <AuthForm mode="signup" action={signUpAction} />
    </ManagerAuthFrame>
  );
}
