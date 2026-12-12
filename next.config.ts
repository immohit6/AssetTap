import type { NextConfig } from "next";
import { marketingRedirects } from "./lib/marketing-redirects";

const isProd = process.env.NODE_ENV === "production";

// The browser only ever talks to this site (all data access is via server actions), so connect-src is 'self'.
// 'unsafe-inline' for scripts/styles is required by Next.js' inline bootstrap; the rest still blocks framing,
// plugin content, base-tag hijacking and form posts to other sites.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

export const TOKEN_PAGE_HEADERS = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store, private" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: { serverActions: { bodySizeLimit: "2mb" } },  // spreadsheet uploads (capped at 1 MB in code)
  // Off unless MARKETING_SITE_URL is a plain https address (see lib/marketing-redirects.ts).
  async redirects() {
    return marketingRedirects(process.env.MARKETING_SITE_URL);
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          ...(isProd
            ? [
                { key: "Content-Security-Policy", value: csp },
                { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
              ]
            : []),
        ],
      },
      {
        // Every page under a QR label (/a/<token>, its tasks and inspect pages, anything added later) and every kiosk page carries a secret
        // token in the URL: never leak it through Referer, never cache it, never let a search engine or link preview keep it.
        source: "/a/:path*",
        headers: TOKEN_PAGE_HEADERS,
      },
      { source: "/kiosk/:path*", headers: TOKEN_PAGE_HEADERS },
    ];
  },
};

export default nextConfig;
