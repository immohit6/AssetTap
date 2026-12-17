/** Where a finished sign-in or code step may send someone. Anything else is ignored, so a crafted link can never take a person to another site (no open redirect). */
const ANY = /^\/(manage|platform)(\/[a-z0-9-]+){0,3}$/;
const PLATFORM = /^\/platform(\/[a-z0-9-]+){0,3}$/;

export const safeNext = (value: unknown, fallback: string): string => (typeof value === "string" && value.length <= 200 && ANY.test(value) ? value : fallback);
export const safePlatformNext = (value: unknown, fallback: string): string => (typeof value === "string" && value.length <= 200 && PLATFORM.test(value) ? value : fallback);
