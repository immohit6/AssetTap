import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const config = JSON.parse(readFileSync(join(__dirname, "..", "..", "vercel.json"), "utf8")) as { crons?: { path: string; schedule: string }[] };

describe("scheduled jobs (vercel.json)", () => {
  it("runs the notification job, and only through a route that exists", () => {
    const job = config.crons?.find((c) => c.path === "/api/jobs/notifications");
    expect(job).toBeTruthy();
    const route = readFileSync(join(__dirname, "..", "..", "app", "api", "jobs", "notifications", "route.ts"), "utf8");
    expect(route).toMatch(/export const GET = run/);          // Vercel Cron calls with GET
    expect(route).toMatch(/verifyBearer/);                    // and the route still insists on the secret
  });
  it("is no more frequent than once a day, so the free Vercel plan accepts the deployment", () => {
    for (const c of config.crons ?? []) {
      const [minute, hour] = c.schedule.split(" ");
      expect(minute, c.schedule).toMatch(/^\d+$/);            // a single minute, not */15 or lists
      expect(hour, c.schedule).toMatch(/^\d+$/);              // a single hour
      expect(c.schedule.split(" ").slice(2)).toEqual(["*", "*", "*"]);
    }
  });
});
