import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LegalDocument } from "@/components/LegalDocument";
import { getPublishedLegal } from "@/lib/company";

/** Marked as a draft and kept out of search results until the owner publishes the text in the owner portal. */
export async function generateMetadata(): Promise<Metadata> {
  const published = await getPublishedLegal("terms");
  return published
    ? { title: "Terms of service", description: "Terms covering subscriptions, billing and use of Asset Tap.", robots: { index: true, follow: true } }
    : { title: "Terms of service (draft)", description: "Terms covering subscriptions, billing and use of Asset Tap.", robots: { index: false, follow: true } };
}

export const dynamic = "force-dynamic";

export default async function Page() {
  const source = readFileSync(join(process.cwd(), "docs/legal/TERMS_OF_SERVICE.md"), "utf8");
  return <LegalDocument source={source} current="terms" published={await getPublishedLegal("terms")} />;
}
