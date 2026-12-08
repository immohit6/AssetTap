import type { Metadata } from "next";
import { AuthForm } from "@/components/AuthForm";
import { ManagerAuthFrame } from "@/components/ManagerAuthFrame";
import { loginAction } from "../auth-actions";

export const metadata: Metadata = { title: "Manager log in" };

export default function Page() {
  return (
    <ManagerAuthFrame title="Manager log in">
      <AuthForm mode="login" action={loginAction} />
    </ManagerAuthFrame>
  );
}
