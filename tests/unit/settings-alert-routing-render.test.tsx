import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...r}>{children}</a> }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/components/ShiftRulesEditor", () => ({ ShiftRulesEditor: () => null, ShiftCollectionPolicy: () => null }));
vi.mock("../../app/manage/actions", () => {
  const f = async () => {};
  return { saveAlertSettingsAction: f, saveAutoMissingAction: f, saveAlertRoutesAction: f, saveMarketingChoiceAction: f, saveNotificationPrefsAction: f, setBadgeSigninAction: f };
});

const state: { canEdit: boolean; routing: unknown; routingError: unknown } = { canEdit: true, routing: null, routingError: null };
const rpc = vi.fn(async (fn: string) => {
  if (fn === "facility_alert_routing") return { data: state.routing, error: state.routingError };
  if (fn === "my_marketing_status") return { data: { subscribed: false }, error: null };
  return { data: null, error: null };
});
const table = (rows: unknown[]) => ({ select: () => ({ eq: () => ({ order: async () => ({ data: rows, error: null }) }), then: (r: (v: unknown) => unknown) => r({ data: rows, error: null }) }) });
vi.mock("@/lib/auth", () => ({
  getManagerContext: async () => ({
    supabase: { rpc: (fn: string) => rpc(fn), from: (t: string) => table(t === "shifts" ? [] : []) },
    facility: { id: "fac-1", name: "North Ward", timezone: "Australia/Melbourne", due_rule: "shift_end", overdue_hours: 8, grace_minutes: 0, alerts_enabled: true, escalate_after_minutes: 60, auto_missing_days: null, badge_signin: false, early_collect_minutes: 15, out_of_shift_policy: "block" },
    can: (p: string) => (p === "manage_shifts" ? state.canEdit : true),
  }),
}));

import SettingsPage from "@/app/manage/settings/page";
const render = async () => html(await SettingsPage({ searchParams: Promise.resolve({}) }));

const two = { managers: [{ user_id: "u-1", email: "owner@example.test", role: "owner" }, { user_id: "u-2", email: "maint@example.test", role: "facility_manager" }], routes: {} };

beforeEach(() => { state.canEdit = true; state.routing = two; state.routingError = null; rpc.mockClear(); });

describe("Settings: who gets which alerts", () => {
  it("shows a checkbox per manager for each of the eight kinds, labelled with their role", async () => {
    const out = await render();
    expect(out).toContain("Who gets which alerts");
    expect((out.match(/name="route_overdue"/g) ?? []).length).toBe(2);
    for (const k of ["overdue", "fault", "maintenance", "handover", "task", "missing", "quarantine", "warranty"]) expect(out).toContain(`name="route_${k}"`);
    expect(out).toContain("maint@example.test");
    expect(out).toContain("(facility manager)");
    expect(out).toContain("(owner)");
  });
  it("ticks only the people already chosen for a kind", async () => {
    state.routing = { ...two, routes: { fault: ["u-2"] } };
    const out = await render();
    const inputs = out.match(/<input[^>]*name="route_fault"[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(2);
    expect(inputs.filter(i => i.includes("checked"))).toHaveLength(1);
    expect(inputs.find(i => i.includes("checked"))).toContain('value="u-2"');
    expect((out.match(/<input[^>]*name="route_overdue"[^>]*checked/g) ?? [])).toHaveLength(0);
  });
  it("is hidden, and never even asks the database, for someone who cannot change alert settings", async () => {
    state.canEdit = false;
    const out = await render();
    expect(out).not.toContain("Who gets which alerts");
    expect(out).not.toContain('name="route_overdue"');
    expect(rpc.mock.calls.some(c => c[0] === "facility_alert_routing")).toBe(false);
  });
  it("explains instead of showing empty choices when only one person manages the facility", async () => {
    state.routing = { managers: [two.managers[0]], routes: {} };
    const out = await render();
    expect(out).toContain("Only one person manages North Ward");
    expect(out).not.toContain('name="route_overdue"');
  });
  it("shows a plain warning, and does not break Settings, when the list cannot be loaded", async () => {
    state.routing = null; state.routingError = { message: "boom" };
    const out = await render();
    expect(out).toContain("The list of managers could not be loaded");
    expect(out).toContain("Alerts by email");          // the rest of Settings still renders
    expect(out).not.toContain("boom");                 // raw database errors are never shown
  });
});
