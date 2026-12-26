/**
 * Staff, admin and promotional email each come from their own address and are never mixed up.
 * The rules live in lib/notifications/streams.ts and are applied by every sender of email in the app.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/env", () => ({ serverEnv: () => ({ APP_URL: "https://app.example.test" }) }));

import { pickSenders } from "@/lib/company-format";
import { drainOutbox, type Outbox, type Sender } from "@/lib/notifications/drain";
import { drainAccountNotices } from "@/lib/notifications/account-notices";
import { drainOwnerNotices } from "@/lib/notifications/owner-notices";
import { ACCOUNT_NOTICE_STREAM, OWNER_NOTICE_STREAM, STREAM_FOR_KIND, NoSenderError, addressed, addressedPromotion, routingFor } from "@/lib/notifications/streams";
import type { Message, NotificationKind, QueuedNotification } from "@/lib/notifications/templates";

const STAFF = { email: "alerts@assettap.com.au", name: "Asset Tap alerts" };
const ADMIN = { email: "no-reply@assettap.com.au", name: "Asset Tap" };
const BILLING = { email: "billing@assettap.com.au", name: "Asset Tap billing" };
const PROMO = { email: "hello@news.assettap.com.au", name: "Asset Tap news" };
const routing = (s: Parameters<typeof pickSenders>[0]) => routingFor({ senders: pickSenders(s), support: "help@assettap.com.au", sales: "hello@assettap.com.au" });
const ALL = routing({ staff_email: STAFF.email, staff_name: STAFF.name, admin_email: ADMIN.email, admin_name: ADMIN.name, promo_email: PROMO.email, promo_name: PROMO.name });
const base: Message = { to: "someone@example.test", subject: "Hello", text: "Body" };

const KINDS: NotificationKind[] = ["overdue_manager", "overdue_owner", "fault", "maintenance_due", "missing_auto", "guest_access_ended", "handover_reminder", "handover_escalation",
  "task_reminder", "task_missed", "task_escalation", "asset_quarantined", "warranty_expiry"];
const rowOf = (kind: NotificationKind, i: number): QueuedNotification => ({ id: `r${i}`, kind, recipient_email: "boss@example.test", attempts: 1,
  payload: { asset_id: "11111111-2222-4333-8444-555555555555", asset_name: "Ward phone 1", facility_name: "Sunrise Lodge", timezone: "Australia/Melbourne", due_at: "2026-12-01T10:00:00Z", minutes_overdue: 90 } });
class Mailbox implements Sender { sent: Message[] = []; async send(m: Message) { this.sent.push(m); } }
class Queue implements Outbox {
  claimed = 0; results = new Map<string, boolean>(); private taken = new Set<string>();
  constructor(private rows: QueuedNotification[]) {}
  async claim(limit: number) { this.claimed++; const out = this.rows.filter((r) => !this.taken.has(r.id)).slice(0, limit); out.forEach((r) => this.taken.add(r.id)); return out; }
  async complete(id: string, ok: boolean) { this.results.set(id, ok); }
}
beforeEach(() => rpc.mockReset());

describe("the three kinds are kept apart", () => {
  it("every alert kind is a staff email, and there is no kind left without a stream", () => {
    for (const k of KINDS) expect(STREAM_FOR_KIND[k], k).toBe("staff");
    expect(Object.keys(STREAM_FOR_KIND).sort()).toEqual([...KINDS].sort());
    expect(ACCOUNT_NOTICE_STREAM).toBe("admin");   // authenticator reset
    expect(OWNER_NOTICE_STREAM).toBe("admin");     // plan change to the owner
  });
  it("a message is sent from its own kind's address and nobody else's, with a real reply address", () => {
    const staff = addressed(base, "staff", ALL), admin = addressed(base, "admin", ALL);
    expect([staff.from, staff.stream, staff.replyTo]).toEqual([STAFF, "staff", "help@assettap.com.au"]);
    expect([admin.from, admin.stream, admin.replyTo]).toEqual([ADMIN, "admin", "help@assettap.com.au"]);
    const promo = addressedPromotion(base, ALL, { unsubscribeUrl: "https://assettap.com.au/unsubscribe?t=abc", oneClickUrl: "https://assettap.com.au/api/unsubscribe?t=abc" });
    expect([promo.from, promo.stream, promo.replyTo]).toEqual([PROMO, "promotion", "hello@assettap.com.au"]);
  });
  it("a caller cannot choose the address: whatever 'from' it puts on a message is replaced", () => {
    const sneaky = addressed({ ...base, from: PROMO, stream: "promotion", replyTo: "x@evil.test" }, "staff", ALL);
    expect([sneaky.from, sneaky.stream, sneaky.replyTo]).toEqual([STAFF, "staff", "help@assettap.com.au"]);
  });
  it("billing mail has its own sender, replies to the accounts address, and borrows only the admin address, never the staff or promotional one", () => {
    const r = routingFor({ senders: pickSenders({ admin_email: ADMIN.email, billing_email: BILLING.email, billing_name: BILLING.name, staff_email: STAFF.email, promo_email: PROMO.email }), support: "help@assettap.com.au", sales: "hello@assettap.com.au", accounts: "accounts@assettap.com.au" });
    const m = addressed(base, "billing", r);
    expect([m.from, m.stream, m.replyTo]).toEqual([BILLING, "billing", "accounts@assettap.com.au"]);
    const noBilling = routing({ admin_email: ADMIN.email, staff_email: STAFF.email, promo_email: PROMO.email });
    expect(addressed(base, "billing", noBilling).from).toEqual({ email: ADMIN.email, name: "Asset Tap" });
    expect(addressed(base, "billing", noBilling).replyTo).toBe("help@assettap.com.au");   // no accounts address: replies go to support
    expect(() => addressed(base, "billing", routing({ staff_email: STAFF.email, promo_email: PROMO.email }))).toThrow(NoSenderError);
  });
  it("staff alerts use the admin address until a staff address is entered, and never the promotional one", () => {
    const r = routing({ admin_email: ADMIN.email, admin_name: ADMIN.name, promo_email: PROMO.email });
    expect(addressed(base, "staff", r).from).toEqual(ADMIN);
    const onlyPromo = routing({ promo_email: PROMO.email });
    expect(() => addressed(base, "staff", onlyPromo)).toThrow(NoSenderError);
    expect(() => addressed(base, "admin", onlyPromo)).toThrow(NoSenderError);
  });
  it("promotions never borrow another address, and need an https unsubscribe link", () => {
    const noPromo = routing({ staff_email: STAFF.email, admin_email: ADMIN.email });
    expect(() => addressedPromotion(base, noPromo, { unsubscribeUrl: "https://assettap.com.au/u", oneClickUrl: "https://assettap.com.au/o" })).toThrow(NoSenderError);
    for (const bad of ["", "http://assettap.com.au/u", "javascript:alert(1)", "mailto:a@b.co", "https://", "//assettap.com.au/u", "https://a.com/ x"])
      expect(() => addressedPromotion(base, ALL, { unsubscribeUrl: bad, oneClickUrl: "https://assettap.com.au/o" }), bad).toThrow(/unsubscribe/);
    for (const bad of ["", "http://assettap.com.au/o", "javascript:alert(1)", "https://"])   // the one-tap address is checked just the same
      expect(() => addressedPromotion(base, ALL, { unsubscribeUrl: "https://assettap.com.au/u", oneClickUrl: bad }), bad).toThrow(/unsubscribe/);
    const ok = addressedPromotion(base, ALL, { unsubscribeUrl: "https://assettap.com.au/u?t=1", oneClickUrl: "https://assettap.com.au/o?t=1" });
    expect([ok.unsubscribeUrl, ok.unsubscribeOneClickUrl]).toEqual(["https://assettap.com.au/u?t=1", "https://assettap.com.au/o?t=1"]);
  });
  it("nothing but a promotion is ever sent from the promotional address", () => {
    for (const stream of ["staff", "admin"] as const) expect(addressed(base, stream, ALL).from?.email).not.toBe(PROMO.email);
  });
});

describe("queued alerts (staff)", () => {
  it("every kind goes out as a staff email from the staff address", async () => {
    const mail = new Mailbox(), q = new Queue(KINDS.map(rowOf));
    expect(await drainOutbox({ outbox: q, sender: mail, appUrl: "https://app.example.test", routing: ALL })).toEqual({ sent: KINDS.length, failed: 0 });
    for (const m of mail.sent) expect([m.stream, m.from, m.replyTo]).toEqual(["staff", STAFF, "help@assettap.com.au"]);
    expect(mail.sent.some((m) => m.from?.email === ADMIN.email || m.from?.email === PROMO.email)).toBe(false);
  });
  it("with no staff or admin address nothing is claimed or sent, so the alerts wait in the queue", async () => {
    const mail = new Mailbox(), q = new Queue(KINDS.map(rowOf));
    const none = routing({ promo_email: PROMO.email });   // only a promotional address: it must not be used for alerts
    expect(await drainOutbox({ outbox: q, sender: mail, appUrl: "https://app.example.test", routing: none })).toEqual({ sent: 0, failed: 0, skipped: "no_staff_sender" });
    expect(q.claimed).toBe(0);
    expect(mail.sent).toEqual([]);
  });
  it("once an address is entered, the waiting alerts go out", async () => {
    const mail = new Mailbox(), q = new Queue([rowOf("fault", 1)]);
    await drainOutbox({ outbox: q, sender: mail, appUrl: "https://app.example.test", routing: routing({}) });
    expect(mail.sent).toHaveLength(0);
    expect(await drainOutbox({ outbox: q, sender: mail, appUrl: "https://app.example.test", routing: ALL })).toMatchObject({ sent: 1 });
    expect(mail.sent[0]!.from).toEqual(STAFF);
  });
});

describe("account emails (admin)", () => {
  it("the authenticator-reset notice comes from the admin address, not the staff or promotional one", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "claim_account_notices" ? { data: [{ id: "a", kind: "mfa_reset", email: "a@x.test" }], error: null } : { data: null, error: null }));
    const mail = new Mailbox();
    expect(await drainAccountNotices(mail, "https://app.example.test", "help@assettap.com.au", ALL)).toEqual({ sent: 1, failed: 0 });
    expect([mail.sent[0]!.stream, mail.sent[0]!.from]).toEqual(["admin", ADMIN]);
  });
  it("with no admin address it claims nothing", async () => {
    const mail = new Mailbox();
    const staffOnly = routing({ staff_email: STAFF.email, promo_email: PROMO.email });
    expect(await drainAccountNotices(mail, "https://app.example.test", "help@assettap.com.au", staffOnly)).toEqual({ sent: 0, failed: 0, skipped: "no_admin_sender" });
    expect(rpc).not.toHaveBeenCalled();
    expect(mail.sent).toEqual([]);
  });
  it("plan-change notices to the owner come from the admin address, and wait when there is none", async () => {
    const notice = { id: "n1", email: "owner@x.test", org_name: "Org", old_plan: "Essential", new_plan: "Standard", old_interval: "monthly", new_interval: "monthly", direction: "upgrade",
      old_price_cents: 2900, new_price_cents: 4900, quantity: 1, monthly_revenue_change_cents: 2000, effective_at: "2026-12-12T00:00:00Z", source: "in_app", requester_email: null, reason: null, affected: {} };
    rpc.mockImplementation(async (fn: string) => (fn === "claim_owner_notices" ? { data: [notice], error: null } : { data: null, error: null }));
    const mail = new Mailbox();
    expect(await drainOwnerNotices(mail, "https://app.example.test", ALL)).toEqual({ sent: 1, failed: 0 });
    expect([mail.sent[0]!.stream, mail.sent[0]!.from]).toEqual(["admin", ADMIN]);
    rpc.mockClear();
    expect(await drainOwnerNotices(mail, "https://app.example.test", routing({ promo_email: PROMO.email }))).toEqual({ sent: 0, failed: 0, skipped: "no_admin_sender" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
