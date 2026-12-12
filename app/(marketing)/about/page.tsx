import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";
import { Arrow } from "../site-ui";

export const metadata: Metadata = { title: "About us" };

export default async function Page() {
  const { founderStory } = await getSiteSettings();
  return (
    <section className="page-hero story-page" aria-labelledby="about-title">
      <div className="wrap">
        <p className="eyebrow">About AssetTap</p>
        <h1 className="page-title" id="about-title">Ten years of asking, <em>“Who’s got the phone?”</em></h1>
        <div className="story-text">
          {founderStory.split(/\n\s*\n/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
          <p className="story-signature">Founder, AssetTap</p>
        </div>
        <div className="hero-actions"><Link className="button" href="/contact">Contact us<Arrow /></Link></div>
      </div>
    </section>
  );
}
