import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
const rpc = vi.fn();
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getManagerContext: async () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }) }));

import { saveMarketingChoiceAction } from "@/app/manage/actions";
import { okMessage } from "@/lib/flash";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const run = async (o: Record<string, string>) => { try { await saveMarketingChoiceAction(form(o)); return "no redirect"; } catch (e) { return (e as Error).message.replace("REDIRECT:", ""); } };

beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: true, error: null }); });

describe("news and offers choice", () => {
  it("is off unless the box is ticked, and records exactly what was chosen for the signed-in person", async () => {
    expect(await run({})).toMatch(/ok=marketing_off/);
    expect(rpc).toHaveBeenLastCalledWith("my_marketing_set", { p_subscribed: false });
    expect(await run({ news: "on" })).toMatch(/ok=marketing_on/);
    expect(rpc).toHaveBeenLastCalledWith("my_marketing_set", { p_subscribed: true });
    for (const odd of ["true", "1", "yes", "ON", ""]) { await run({ news: odd }); expect(rpc).toHaveBeenLastCalledWith("my_marketing_set", { p_subscribed: false }); }
  });
  it("only ever acts on the signed-in person: the request has no way to name anyone else", async () => {
    await run({ news: "on", user: "11111111-2222-4333-8444-555555555555", p_user: "11111111-2222-4333-8444-555555555555" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(Object.keys((rpc.mock.calls[0]![1] as object))).toEqual(["p_subscribed"]);
  });
  it("shows an error, not success, when the database refuses", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Not authorised" } });
    expect(await run({ news: "on" })).toMatch(/error=/);
  });
  it("both messages exist for the page to show", () => {
    expect(okMessage("marketing_on")).toMatch(/unsubscribe/i);
    expect(okMessage("marketing_off")).toMatch(/not get/i);
  });
});
