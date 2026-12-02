import { describe, expect, it } from "vitest";
import { escapeCsvCell, toCsv } from "@/lib/csv";

describe("CSV export escaping", () => {
  it("passes plain values through and renders null/undefined as empty", () => {
    expect(escapeCsvCell("Ward phone 1")).toBe("Ward phone 1");
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
    expect(escapeCsvCell(42)).toBe("42");
  });
  it("quotes commas, quotes and newlines (RFC 4180)", () => {
    expect(escapeCsvCell("a,b")).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(escapeCsvCell("line1\r\nline2")).toBe('"line1\r\nline2"');
  });
  it.each(["=SUM(A1:A9)", "+61 400 000 000", "-2+3", "@cmd", "=HYPERLINK(\"http://evil\",\"x\")", "\tTabbed", "\rReturn"])(
    "neutralises formula injection: %j", (cell) => {
      const out = escapeCsvCell(cell);
      const unquoted = out.startsWith('"') ? out.slice(1) : out;
      expect(unquoted.startsWith("'")).toBe(true);
      expect(unquoted.startsWith("'" + cell.slice(0, 1))).toBe(true);
    });
  it("does not touch values that merely contain those characters later on", () => {
    expect(escapeCsvCell("a=b")).toBe("a=b");
    expect(escapeCsvCell("x-y")).toBe("x-y");
    expect(escapeCsvCell("mail@example.com")).toBe("mail@example.com");
  });
  it("combines quoting and neutralising", () => {
    expect(escapeCsvCell('=1+1,"x"')).toBe('"\'=1+1,""x"""');
  });
  it("builds CRLF-terminated rows with a header", () => {
    expect(toCsv(["when", "note"], [["2026-12-01", "=bad"], ["2026-12-02", "ok, fine"]]))
      .toBe("when,note\r\n2026-12-01,'=bad\r\n2026-12-02,\"ok, fine\"\r\n");
  });
});
