import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

import { loadFaultCategories, noteWithCategory } from "@/lib/fault-categories";
import { composeFaultNote } from "@/lib/fault-note";

const LIST = [{ key: "battery", label: "Battery problem" }, { key: "damaged", label: "Damaged" }];
beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: LIST, error: null }); });

describe("composeFaultNote", () => {
  it("joins the category and the note", () => { expect(composeFaultNote("Battery problem", "dies after an hour")).toBe("Battery problem: dies after an hour"); });
  it("keeps only what there is", () => {
    expect(composeFaultNote("Damaged", undefined)).toBe("Damaged");
    expect(composeFaultNote(undefined, "  cracked  ")).toBe("cracked");
    expect(composeFaultNote(undefined, undefined)).toBeUndefined();
    expect(composeFaultNote("  ", "  ")).toBeUndefined();
  });
  it("never goes past 200 characters and drops control characters from the label", () => {
    expect(composeFaultNote("Battery problem", "x".repeat(300))!.length).toBe(200);
    expect(composeFaultNote("Bad\r\nlabel", "n")).toBe("Bad label: n");
  });
});

describe("loading the list", () => {
  it("returns the active categories", async () => { expect(await loadFaultCategories()).toEqual(LIST); });
  it("returns none (never throws) if the database errors, so reporting a fault still works", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    expect(await loadFaultCategories()).toEqual([]);
    rpc.mockRejectedValue(new Error("network"));
    expect(await loadFaultCategories()).toEqual([]);
  });
  it("ignores malformed rows", async () => {
    rpc.mockResolvedValue({ data: [{ key: "ok", label: "Fine" }, { key: 5 }, null, { label: "no key" }], error: null });
    expect(await loadFaultCategories()).toEqual([{ key: "ok", label: "Fine" }]);
  });
});

describe("the note recorded for a fault", () => {
  it("with no category, the note is passed through untouched and the list is not even read", async () => {
    expect(await noteWithCategory(undefined, "cracked screen")).toBe("cracked screen");
    expect(await noteWithCategory(undefined, undefined)).toBeUndefined();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("the label comes from the database list, never from the browser", async () => {
    expect(await noteWithCategory("battery", "dies fast")).toBe("Battery problem: dies fast");
    expect(await noteWithCategory("damaged", undefined)).toBe("Damaged");
  });
  it("an unknown or switched-off category is dropped, and the fault is still reported with the note", async () => {
    expect(await noteWithCategory("made_up", "cracked screen")).toBe("cracked screen");
    expect(await noteWithCategory("made_up", undefined)).toBeUndefined();
  });
  it("if the list cannot be read, the fault is still reported with the note", async () => {
    rpc.mockRejectedValue(new Error("network"));
    expect(await noteWithCategory("battery", "dies fast")).toBe("dies fast");
  });
});
