import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ serverEnv: () => ({ PIN_PEPPER: "test-pepper-0123456789abcdef", APP_URL: "https://app.example.test" }) }));
const logged = vi.fn();
vi.mock("@/lib/log", () => ({ logServerError: (...a: unknown[]) => logged(...a) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));

const rpc = vi.fn();
const getUser = vi.fn();
const supabase = { rpc: (...a: unknown[]) => rpc(...a), auth: { getUser: () => getUser() } };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase }));
const requirePlatform = vi.fn();
vi.mock("@/lib/platform", () => ({ requirePlatform: (...a: unknown[]) => requirePlatform(...a), platformWhen: () => "" }));
const getContacts = vi.fn();
vi.mock("@/lib/company", () => ({ getContacts: () => getContacts() }));
const configured = vi.fn();
vi.mock("@/lib/notifications/sender", () => ({ configuredSender: () => configured() }));

import { sendTestEmailAction } from "@/app/platform/(console)/platform-actions";
import { verifyUnsubscribeToken } from "@/lib/marketing";

const OWNER = "3b241101-e2bb-4255-8caf-4136c566a962";
const sent: Record<string, unknown>[] = [];
const sender = { send: vi.fn(async (m: Record<string, unknown>) => { sent.push(m); }) };
const IDS = {
  staff: { email: "alerts@assettap.com.au", name: "Asset Tap alerts" }, admin: { email: "no-reply@assettap.com.au", name: "Asset Tap" },
  billing: { email: "billing@assettap.com.au", name: "Asset Tap billing" }, promotion: { email: "hello@news.assettap.com.au", name: "Asset Tap news" },
};
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const run = async (o: Record<string, string>) => { try { await sendTestEmailAction(form(o)); return "no redirect"; } catch (e) { return decodeURIComponent((e as Error).message.replace("REDIRECT:", "")); } };

beforeEach(() => {
  sent.length = 0; sender.send.mockClear(); sender.send.mockImplementation(async (m) => { sent.push(m); });
  rpc.mockReset(); logged.mockReset(); getUser.mockReset(); configured.mockReset(); getContacts.mockReset(); requirePlatform.mockReset();
  rpc.mockResolvedValue({ data: "owner@example.test", error: null });
  getUser.mockResolvedValue({ data: { user: { id: OWNER } } });
  requirePlatform.mockResolvedValue({ supabase });
  configured.mockReturnValue(sender);
  getContacts.mockResolvedValue({ support: "help@assettap.com.au", sales: "hello@assettap.com.au", privacy: "p@assettap.com.au", accounts: "accounts@assettap.com.au", legalName: null, abn: null, senders: IDS });
});

describe("send a test email", () => {
  it("sends one clearly labelled test, from the saved address of that kind, to the owner's own address", async () => {
    const out = await run({ stream: "staff" });
    expect(out).toMatch(/^\/platform\/company\?ok=Test staff alert email sent/);
    expect(rpc).toHaveBeenCalledWith("platform_email_test_request", { p_stream: "staff" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "owner@example.test", from: IDS.staff, stream: "staff", replyTo: "help@assettap.com.au" });
    expect(String(sent[0]!.subject)).toMatch(/^\[Test\]/);
    expect(String(sent[0]!.text)).toMatch(/nothing needs doing/i);
  });
  it("each kind uses its own address, and billing replies to the accounts address", async () => {
    for (const kind of ["admin", "billing", "promotion", "staff"] as const) { sent.length = 0; await run({ stream: kind }); expect(sent[0]!.from, kind).toEqual(IDS[kind]); expect(sent[0]!.stream).toBe(kind); }
    sent.length = 0; await run({ stream: "billing" }); expect(sent[0]!.replyTo).toBe("accounts@assettap.com.au");
  });
  it("the promotional test carries working unsubscribe links for the owner", async () => {
    await run({ stream: "promotion" });
    const m = sent[0]!;
    expect(String(m.unsubscribeUrl).startsWith("https://app.example.test/unsubscribe?t=")).toBe(true);
    expect(String(m.unsubscribeOneClickUrl).startsWith("https://app.example.test/api/unsubscribe?t=")).toBe(true);
    expect(verifyUnsubscribeToken(decodeURIComponent(String(m.unsubscribeUrl).split("t=")[1] ?? ""))).toBe(OWNER);
    sent.length = 0; await run({ stream: "staff" });
    expect(sent[0]).not.toHaveProperty("unsubscribeUrl");   // only promotions carry one
  });
  it("can only ever go to the address the database returns, never one supplied with the request", async () => {
    await run({ stream: "admin", to: "attacker@evil.test", email: "attacker@evil.test", from: "ceo@evil.test" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("owner@example.test");
    expect((sent[0]!.from as { email: string }).email).toBe(IDS.admin.email);
  });
  it("does nothing, and uses none of the hourly limit, while no email provider is connected", async () => {
    configured.mockReturnValue(null);
    expect(await run({ stream: "staff" })).toMatch(/No email provider is connected yet/);
    expect(rpc).not.toHaveBeenCalled(); expect(sent).toHaveLength(0);
  });
  it("does nothing, and uses none of the limit, when no address is saved for that kind", async () => {
    getContacts.mockResolvedValue({ support: "h", sales: "s", privacy: "p", accounts: null, legalName: null, abn: null, senders: { ...IDS, promotion: null } });
    expect(await run({ stream: "promotion" })).toMatch(/Save a sending address for promotional emails first/);
    expect(rpc).not.toHaveBeenCalled(); expect(sent).toHaveLength(0);
  });
  it("refuses an unknown kind before anything else happens", async () => {
    for (const bad of ["", "all", "STAFF", "marketing", "staff; drop table x"]) expect(await run({ stream: bad }), bad).toMatch(/not understood/);
    expect(await run({})).toMatch(/not understood/);
    expect(rpc).not.toHaveBeenCalled(); expect(requirePlatform).not.toHaveBeenCalled();
  });
  it("only the platform owner gets that far", async () => {
    requirePlatform.mockImplementation(() => { throw new Error("NOT_FOUND"); });
    await expect(sendTestEmailAction(form({ stream: "staff" }))).rejects.toThrow("NOT_FOUND");
    expect(requirePlatform).toHaveBeenCalledWith("owner");
    expect(rpc).not.toHaveBeenCalled(); expect(sent).toHaveLength(0);
  });
  it("sends nothing when the database refuses: stale authenticator code, the hourly limit, or any other reason", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Enter your authenticator code again to do this" } });
    expect(await run({ stream: "staff" })).toBe("/platform/mfa?reauth=1&next=/platform/company");
    rpc.mockResolvedValue({ data: null, error: { message: "Too many test emails. Try again in an hour" } });
    expect(await run({ stream: "staff" })).toMatch(/Too many test emails/);
    rpc.mockResolvedValue({ data: null, error: { message: "relation \"secret_table\" exploded" } });
    const out = await run({ stream: "staff" });
    expect(out).toMatch(/Something went wrong/); expect(out).not.toMatch(/secret_table/);
    expect(logged).toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
  it("a provider failure gives a plain message, never the provider's text, and is logged", async () => {
    sender.send.mockRejectedValue(new Error("550 relay denied for secret-key=abc123"));
    const out = await run({ stream: "billing" });
    expect(out).toMatch(/could not be sent/); expect(out).not.toMatch(/abc123|relay/);
    expect(logged).toHaveBeenCalledWith("platform_test_email_send_failed", expect.anything());
  });
});
