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
  it("has a send-only route for the database's 15-minute job, behind the same secret", () => {
    const route = readFileSync(join(__dirname, "..", "..", "app", "api", "jobs", "send", "route.ts"), "utf8");
    expect(route).toMatch(/export const POST = run/);         // pg_net posts
    expect(route).toMatch(/verifyBearer\(request\.headers\.get\("authorization"\), env\.CRON_SECRET\)/);
    const sql = readFileSync(join(__dirname, "..", "..", "supabase", "migrations", "20270119000800_frequent_sweeps.sql"), "utf8");
    expect(sql).toContain("/api/jobs/send");
    expect(sql).toMatch(/'3,18,33,48 \* \* \* \*'/);
  });
});
