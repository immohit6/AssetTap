/**
 * One public front door (owner decision, 12 Dec 2026).
 *
 * The public website lives on its own site. When `MARKETING_SITE_URL` is set to that site's https origin, the app's old built-in
 * marketing pages send visitors there instead, so there are never two different public sites saying different things.
 * The app keeps everything that needs an account or the database: sign-up, login, manager and staff screens, Terms and Privacy.
 *
 * Off by default: with the setting empty, or not a plain https origin, no redirect is added and nothing changes.
 * The redirects are temporary (307) on purpose, so switching the setting off puts the pages back and no browser or search engine
 * remembers them for good. This file holds no secret, so it is safe to import from `next.config.ts`.
 */
export type Redirect = { source: string; destination: string; permanent: false };

/** The site address if it is a bare https origin (no path, query, credentials or trailing slash), otherwise null. */
export function marketingOrigin(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!/^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i.test(value)) return null;
  return value.toLowerCase();
}

export function marketingRedirects(raw: string | undefined): Redirect[] {
  const origin = marketingOrigin(raw);
  if (!origin) return [];
  const to = (path: string) => `${origin}${path}`;
  return [
    { source: "/", destination: to("/"), permanent: false },
    { source: "/about", destination: to("/about"), permanent: false },
    { source: "/contact", destination: to("/contact"), permanent: false },
    { source: "/pricing", destination: to("/pricing"), permanent: false },
    { source: "/how-it-works", destination: to("/product"), permanent: false },
    { source: "/for-managers", destination: to("/product"), permanent: false },
    { source: "/help/:path*", destination: to("/docs"), permanent: false },
  ];
}
