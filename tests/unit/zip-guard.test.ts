import { describe, expect, it } from "vitest";
import { zipSync } from "fflate";
import { assertZipIsReasonable, ZipTooLargeError } from "@/lib/zip-guard";
import { ImportFileError, readStaffFile } from "@/lib/staff-import-file";

const bomb = () => zipSync({ "xl/worksheets/sheet1.xml": new Uint8Array(60_000_000) }, { level: 9 });

describe("zip guard (S-14)", () => {
  it("passes a small normal archive", () => {
    expect(() => assertZipIsReasonable(zipSync({ "a.xml": new TextEncoder().encode("<x/>") }))).not.toThrow();
  });
  it("rejects a tiny archive that declares 60 MB of content", () => {
    const z = bomb();
    expect(z.length).toBeLessThan(200_000);
    expect(() => assertZipIsReasonable(z)).toThrow(ZipTooLargeError);
  });
  it("rejects too many entries and non-zips", () => {
    const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`f${i}.xml`, new Uint8Array(1)]));
    expect(() => assertZipIsReasonable(zipSync(many))).toThrow(ZipTooLargeError);
    expect(() => assertZipIsReasonable(new Uint8Array(100))).toThrow(Error);
    expect(() => assertZipIsReasonable(new Uint8Array(100))).not.toThrow(ZipTooLargeError);
  });
  it("readStaffFile turns a bomb into a friendly error before unpacking", async () => {
    const z = bomb();
    const file = { name: "staff.xlsx", size: z.length, arrayBuffer: async () => z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer };
    await expect(readStaffFile(file)).rejects.toThrow(ImportFileError);
    await expect(readStaffFile(file)).rejects.toThrow(/far bigger inside/);
  });
});
