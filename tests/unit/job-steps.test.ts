import { describe, expect, it } from "vitest";
import { runSteps } from "@/lib/jobs/steps";

describe("runSteps (daily job isolation)", () => {
  it("runs every step in order even when one fails, and reports each", async () => {
    const order: string[] = [];
    const r = await runSteps([
      { name: "a", run: async () => { order.push("a"); return 1; } },
      { name: "b", run: async () => { order.push("b"); throw new Error("boom"); } },
      { name: "c", run: async () => { order.push("c"); return 3; } },
    ]);
    expect(order).toEqual(["a", "b", "c"]);
    expect(r.map((x) => [x.name, x.ok])).toEqual([["a", true], ["b", false], ["c", true]]);
    expect(r[1]!.error).toMatch(/boom/);
    expect(r[2]!.value).toBe(3);
  });
  it("a step that hangs is cut off and the next one still runs", async () => {
    const r = await runSteps([{ name: "slow", run: () => new Promise(() => undefined) }, { name: "after", run: async () => "ok" }], { timeoutMs: 20 });
    expect(r[0]).toMatchObject({ ok: false });
    expect(r[0]!.error).toMatch(/timed out/);
    expect(r[1]).toMatchObject({ ok: true, value: "ok" });
  });
  it("never puts a long token-like string in the error text", async () => {
    const r = await runSteps([{ name: "x", run: async () => { throw new Error("bad key sk_test_abcdefghijklmnopqrstuvwxyz123456"); } }]);
    expect(r[0]!.error).not.toMatch(/abcdefghijklmnopqrstuvwxyz/);
  });
});
