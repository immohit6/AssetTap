import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

let inForce: { terms?: string; privacy?: string } | null = { terms: "T1", privacy: "P1" };
const accepted: string[] = [];
vi.mock("@/lib/legal", () => ({
  legalCurrent: async () => inForce,
  recordLegalAcceptance: async (u: string, source: string) => { accepted.push(`${u}:${source}`); return true; },
  legalStatus: async () => ({ ok: true, required: true, missing: [] }),
}));

import { applyMarketingChoice, checkLegalAgreement, loadConsentOptions } from "@/lib/consent";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const rpcs: { fn: string; args?: Record<string, unknown> }[] = [];
const user = (fail = false) => ({ rpc: async (fn: string, args?: Record<string, unknown>) => { rpcs.push({ fn, args }); return { data: {}, error: fail ? { message: "no" } : null }; } });

beforeEach(() => { inForce = { terms: "T1", privacy: "P1" }; accepted.length = 0; rpcs.length = 0; });

describe("what the agreement boxes offer", () => {
  it("offers the versions in force, from the database", async () => {
    expect(await loadConsentOptions()).toEqual({ legalVersions: { termsVersion: "T1", privacyVersion: "P1" }, promotionalEmails: false });
  });
  it("works when only one document is published", async () => {
    inForce = { terms: "T1" };
    expect((await loadConsentOptions()).legalVersions).toEqual({ termsVersion: "T1", privacyVersion: undefined });
  });
  it("stays a disabled preview while nothing requiring acceptance is published, or when it cannot be read", async () => {
    inForce = {}; expect((await loadConsentOptions()).legalVersions).toBeUndefined();
    inForce = null; expect((await loadConsentOptions()).legalVersions).toBeUndefined();
  });
  it("offers promotional email only to a signed-in person whose preference can be recorded", async () => {
    expect((await loadConsentOptions(user())).promotionalEmails).toBe(true);
    expect((await loadConsentOptions(user(true))).promotionalEmails).toBe(false);
    expect((await loadConsentOptions()).promotionalEmails).toBe(false);
  });
});

describe("checking the agreement on the server", () => {
  const ok = { legal_agreement: "1", terms_version: "T1", privacy_version: "P1" };
  it("agreed: ticked, and the versions the person saw are the ones in force", async () => { expect(await checkLegalAgreement(form(ok))).toBe("agreed"); });
  it("missing: not ticked", async () => { expect(await checkLegalAgreement(form({ terms_version: "T1", privacy_version: "P1" }))).toBe("missing"); });
  it("missing: ticked with any other value", async () => { expect(await checkLegalAgreement(form({ ...ok, legal_agreement: "yes" }))).toBe("missing"); });
  it("changed: ticked an older version, because the text was updated while the page was open", async () => {
    expect(await checkLegalAgreement(form({ ...ok, terms_version: "T0" }))).toBe("changed");
    expect(await checkLegalAgreement(form({ ...ok, privacy_version: "" }))).toBe("changed");
  });
  it("a browser that invents or removes versions is never accepted", async () => {
    expect(await checkLegalAgreement(form({ legal_agreement: "1" }))).toBe("changed");
    expect(await checkLegalAgreement(form({ ...ok, terms_version: "T1; drop table x" }))).toBe("changed");
  });
  it("not needed while nothing requiring acceptance is published", async () => { inForce = {}; expect(await checkLegalAgreement(form({}))).toBe("not_needed"); });
  it("unreadable when the versions cannot be read (never treated as agreed)", async () => { inForce = null; expect(await checkLegalAgreement(form(ok))).toBe("unreadable"); });
  it("works with only the Terms published", async () => {
    inForce = { terms: "T1" };
    expect(await checkLegalAgreement(form({ legal_agreement: "1", terms_version: "T1" }))).toBe("agreed");
    expect(await checkLegalAgreement(form({ legal_agreement: "1", terms_version: "T1", privacy_version: "P1" }))).toBe("changed");
  });
});

describe("promotional email choice", () => {
  it("turns promotional email on only when its own box was ticked", async () => {
    await applyMarketingChoice(user(), form({ marketing_opt_in: "1" }));
    expect(rpcs).toEqual([{ fn: "my_marketing_set", args: { p_subscribed: true } }]);
  });
  it("does nothing when it was not ticked, and the legal box never turns it on", async () => {
    await applyMarketingChoice(user(), form({ legal_agreement: "1" }));
    await applyMarketingChoice(user(), form({ marketing_opt_in: "0" }));
    expect(rpcs).toEqual([]);
  });
  it("a failure never blocks sign-up or payment", async () => {
    const boom = { rpc: async () => { throw new Error("down"); } };
    await expect(applyMarketingChoice(boom, form({ marketing_opt_in: "1" }))).resolves.toBeUndefined();
  });
});
