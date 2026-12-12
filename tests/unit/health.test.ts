import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { evaluate, worst, THRESHOLDS, type HealthSnapshot } from "@/lib/health";
import { parseStatus, systemStatus, resetSystemStatusCache } from "@/lib/system-status";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const base: HealthSnapshot = { database: true, last_job: { at: "2027-01-10T06:00:00Z", ok: true }, failed_jobs_7d: 0, outbox_pending: 0, outbox_oldest_minutes: 0, outbox_dead: 0, suspended_orgs: 0, controls: { maintenance_mode: { enabled: false, reason: null, changed_at: "" } } };
const level = (h: HealthSnapshot, id: string) => evaluate(h, NOW).find((c) => c.id === id)!.level;

describe("health thresholds", () => {
  it("a quiet healthy system is ok, and unmeasured things are Not configured (never ok)", () => {
    const cs = evaluate(base, NOW);
    expect(worst(cs)).toBe("ok");
    for (const id of ["uptime", "errors", "email", "backups", "webhook"]) expect(cs.find((c) => c.id === id)!.level).toBe("not_configured");
  });
  it("database down is critical", () => expect(level({ ...base, database: false }, "database")).toBe("critical"));
  it("daily job: never ran or stale warns; recent success is ok; recent failure warns", () => {
    expect(level({ ...base, last_job: null }, "daily_job")).toBe("warning");
    expect(level({ ...base, last_job: { at: "2027-01-08T00:00:00Z", ok: true } }, "daily_job")).toBe("warning");
    expect(level({ ...base, last_job: { at: "2027-01-10T06:00:00Z", ok: false } }, "daily_job")).toBe("warning");
  });
  it("failed runs: boundary values", () => {
    expect(level({ ...base, failed_jobs_7d: THRESHOLDS.jobFailedWeekWarn - 1 }, "job_failures")).toBe("ok");
    expect(level({ ...base, failed_jobs_7d: THRESHOLDS.jobFailedWeekWarn }, "job_failures")).toBe("warning");
    expect(level({ ...base, failed_jobs_7d: THRESHOLDS.jobFailedWeekCritical }, "job_failures")).toBe("critical");
  });
  it("waiting alerts age and dead alerts", () => {
    expect(level({ ...base, outbox_pending: 3, outbox_oldest_minutes: 59 }, "outbox_age")).toBe("ok");
    expect(level({ ...base, outbox_pending: 3, outbox_oldest_minutes: 60 }, "outbox_age")).toBe("warning");
    expect(level({ ...base, outbox_pending: 3, outbox_oldest_minutes: 1440 }, "outbox_age")).toBe("critical");
    expect(level({ ...base, outbox_dead: 10 }, "outbox_dead")).toBe("critical");
  });
  it("an emergency switch left on is flagged", () => expect(level({ ...base, controls: { maintenance_mode: { enabled: true, reason: "x", changed_at: "" } } }, "controls")).toBe("warning"));
});

describe("system status reader", () => {
  it("only an explicit true counts; garbage means normal running", () => {
    expect(parseStatus({ maintenance: true })).toEqual({ maintenance: true, registrations_paused: false, optional_features_off: false });
    expect(parseStatus(null)).toEqual({ maintenance: false, registrations_paused: false, optional_features_off: false });
    expect(parseStatus({ maintenance: "yes" }).maintenance).toBe(false);
  });
  it("fails open when the database cannot be reached or is not configured", async () => {
    resetSystemStatusCache();
    const keep = { u: process.env.NEXT_PUBLIC_SUPABASE_URL, k: process.env.SUPABASE_SERVICE_ROLE_KEY };
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    expect((await systemStatus(1)).maintenance).toBe(false);
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9"; process.env.SUPABASE_SERVICE_ROLE_KEY = "dummy";
    expect((await systemStatus(2)).maintenance).toBe(false);
    if (keep.u) process.env.NEXT_PUBLIC_SUPABASE_URL = keep.u; else delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (keep.k) process.env.SUPABASE_SERVICE_ROLE_KEY = keep.k; else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetSystemStatusCache();
  });
});
