import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import { PlatformLoginForm } from "./PlatformLoginForm";

export const metadata: Metadata = { title: "Operator sign-in", robots: { index: false, follow: false } };

export default function PlatformLoginPage() {
  return (
    <AccountFrame title="Operator sign-in" privateConsole>
      <PlatformLoginForm />
      <p className="mt-6 text-center text-sm text-slate-600">For Asset Tap staff only. Every attempt is logged.</p>
    </AccountFrame>
  );
}
