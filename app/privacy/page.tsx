import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LegalDocument } from "@/components/LegalDocument";
import { getPublishedLegal } from "@/lib/company";

/** Marked as a draft and kept out of search results until the owner publishes the text in the owner portal. */
export async function generateMetadata(): Promise<Metadata> {
  const published = await getPublishedLegal("privacy");
  return published
    ? { title: "Privacy policy", description: "How Asset Tap collects, uses and protects personal information.", robots: { index: true, follow: true } }
    : { title: "Privacy policy (draft)", description: "How Asset Tap collects, uses and protects personal information.", robots: { index: false, follow: true } };
}

export const dynamic = "force-dynamic";

export default async function Page() {
  const source = readFileSync(join(process.cwd(), "docs/legal/PRIVACY_POLICY.md"), "utf8");
  return <LegalDocument source={source} current="privacy" published={await getPublishedLegal("privacy")} />;
}
