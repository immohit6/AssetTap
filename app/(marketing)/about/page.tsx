import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";

export const metadata: Metadata = { title: "About us" };

export default async function Page() {
  const { founderStory } = await getSiteSettings();
  return (
    <section className="wrap story-page" aria-labelledby="about-title">
      <p className="kicker">About Asset Tap</p>
      <h1 className="page-title" id="about-title">Ten years of asking, <em>“Who’s got the phone?”</em></h1>
      <div className="story">
        {founderStory.split(/\n\s*\n/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        <p className="story-signature">Founder, Asset Tap</p>
      </div>
      <div className="route-actions"><Link className="button" href="/contact">Contact us</Link></div>
    </section>
  );
}
