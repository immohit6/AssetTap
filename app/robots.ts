import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: ["/manage", "/a/", "/kiosk", "/onboarding", "/account", "/mfa", "/forgot-password", "/reset-password", "/auth/", "/design-system"] } };
}
