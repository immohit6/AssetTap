import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LegalDocument } from "@/components/LegalDocument";

export const metadata: Metadata = {
  title: "Privacy policy (draft)",
  description: "How Asset Tap collects, uses and protects personal information.",
  robots: { index: false, follow: true },
};

export default function Page() {
  const source = readFileSync(join(process.cwd(), "docs/legal/PRIVACY_POLICY.md"), "utf8");
  return <LegalDocument source={source} current="privacy" />;
}
