import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LegalDocument } from "@/components/LegalDocument";

export const metadata: Metadata = {
  title: "Terms of service (draft)",
  description: "Draft terms covering subscriptions, billing and use of Asset Tap.",
  robots: { index: false, follow: true },
};

export default function Page() {
  const source = readFileSync(join(process.cwd(), "docs/legal/TERMS_OF_SERVICE.md"), "utf8");
  return <LegalDocument source={source} current="terms" />;
}
