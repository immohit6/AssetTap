import "server-only";
import { unstable_cache } from "next/cache";
import { z } from "zod";
import { CONTACT_EMAIL } from "@/lib/site";
import { adminClient } from "@/lib/supabase/admin";

export const siteSettingsSchema = z.object({
  heroHeadline: z.string().trim().min(1).max(80),
  heroAccent: z.string().trim().min(1).max(40),
  heroCopy: z.string().trim().min(1).max(450),
  founderStory: z.string().trim().min(1).max(3000),
  contactEmail: z.email().max(254),
  monthlyPrice: z.coerce.number().int().positive().max(1000000),
  annualPrice: z.coerce.number().int().positive().max(1000000),
});

export type SiteSettings = z.infer<typeof siteSettingsSchema>;

const defaults: SiteSettings = {
  heroHeadline: "Know who has what, on",
  heroAccent: "every shift.",
  heroCopy: "Track who has the ward phone, radio or medication room key. Staff scan to collect and return equipment, and managers can see who has it.",
  founderStory: [
    "I’m a nurse. Over ten years in nursing, I’ve spent more time than I’d like looking for ward phones, radios and keys. You ask the team who had the phone last. Someone thinks it was returned, someone else thinks it’s still out, and you’re piecing it together while the shift is already underway.",
    "I started Asset Tap because I wanted a straightforward answer to a question we kept asking. Who has it right now? A simple scan when someone collects or returns a piece of equipment gives the next person somewhere to look.",
    "I built Asset Tap around the way care teams already work. Staff use a phone camera or a shared ward tablet. Managers can see what’s out, what’s overdue and what needs attention. I want teams to spend less of their shift chasing equipment and more of it doing the work they came to do.",
  ].join("\n\n"),
  contactEmail: CONTACT_EMAIL,
  monthlyPrice: 129,
  annualPrice: 1290,
};

export const siteSettingsTag = "assettap-public-site";

export async function readSiteSettings(): Promise<SiteSettings> {
  const { data, error } = await adminClient().rpc("platform_get_site_settings").abortSignal(AbortSignal.timeout(2500));
  if (error) throw new Error("Website settings could not be loaded.");
  return data === null ? defaults : siteSettingsSchema.parse(data);
}

export const getSiteSettings = unstable_cache(async (): Promise<SiteSettings> => {
  try {
    return await readSiteSettings();
  } catch {
    return defaults;
  }
}, [siteSettingsTag], { tags: [siteSettingsTag], revalidate: 60 });
