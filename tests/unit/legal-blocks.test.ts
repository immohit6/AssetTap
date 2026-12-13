import { describe, expect, it } from "vitest";
import { parseInline, parseLegal, safeHref } from "@/lib/legal-blocks";
import { addressText, cleanVersionName, formatAbn, formatAcn, formatPhone, mailHref, sydneyMidnightIso, telHref } from "@/lib/company-format";

describe("safe links", () => {
  it.each(["https://assettap.com.au/privacy", "https://example.com", "mailto:admin@assettap.com.au"])("keeps %s", (h) => expect(safeHref(h)).toBe(h));
  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>1</script>", "http://example.com", "//example.com", "/relative", "https://user@evil.com",
    "https://a.com/\"onmouseover=\"x", "https://a.com/ b", "mailto:", "mailto:a@b", "vbscript:x", " ", "", "https://", "ftp://x.com", "https://a.com/\u0001"])("refuses %j", (h) => expect(safeHref(h)).toBeNull());
});

describe("parsing the owner's text", () => {
  it("numbered section headings keep their own numbers instead of every one showing 1.", () => {
    const b = parseLegal("1. Who these terms apply to\n\nThese terms are for the organisation.\n\n2. Acceptance and changes to these terms\n\nBy using it you agree.\n\n10. Confidentiality and intellectual property\n\nKeep it private.\n\n4.1 Customer information. You keep your rights.");
    expect(b.map((x) => x.type)).toEqual(["h2", "p", "h2", "p", "h2", "p", "p"]);
    expect(b.filter((x) => x.type === "h2").map((x) => "inline" in x ? x.inline[0]?.text : "")).toEqual(["1. Who these terms apply to", "2. Acceptance and changes to these terms", "10. Confidentiality and intellectual property"]);
  });
  it("a numbered heading with a bracket keeps its style, and a heading directly above its text still works", () => {
    const b = parseLegal("3) Using Asset Tap\nYou must keep your sign-in private.");
    expect(b[0]).toEqual({ type: "h2", inline: [{ text: "3) Using Asset Tap" }] });
    expect(b[1]).toMatchObject({ type: "p" });
  });
  it("a real numbered list stays a list, starting at its own number", () => {
    const a = parseLegal("1. Do this first.\n2. Then this.\n3. Finally this.");
    expect(a).toEqual([{ type: "ol", items: [[{ text: "Do this first." }], [{ text: "Then this." }], [{ text: "Finally this." }]] }]);
    const c = parseLegal("5. Keep going with this step.\n6. And this one.");
    expect(c[0]).toMatchObject({ type: "ol", start: 5 });
    const one = parseLegal("7. You must pay on time.");
    expect(one[0]).toMatchObject({ type: "ol", start: 7 });   // a full sentence is not a heading
  });
  it("never produces markup: tags, scripts and event handlers stay literal text", () => {
    const blocks = parseLegal('# Terms\n\n<script>alert(1)</script> and <img src=x onerror=alert(1)> and <b>bold</b>\n\n[click](javascript:alert(1))\n\n[ok](https://a.com)');
    const json = JSON.stringify(blocks);
    expect(json).toContain("<script>alert(1)</script>");           // text, rendered by React as text
    const links = blocks.flatMap((b) => ("inline" in b ? b.inline : [])).filter((i) => i.href);
    expect(links).toEqual([{ text: "ok", href: "https://a.com" }]);   // the javascript: link lost its link
  });
  it("headings, paragraphs, lists, quotes and rules", () => {
    const b = parseLegal("# One\n\nFirst line\nsecond line\n\n## Two\n\n- a\n- b\n\n1. x\n2. y\n\n> quoted\n> more\n\n---\n\n### Three");
    expect(b.map((x) => x.type)).toEqual(["h1", "p", "h2", "ul", "ol", "quote", "hr", "h3"]);
    expect(b[1]).toEqual({ type: "p", inline: [{ text: "First line second line" }] });
    expect(b[3]).toMatchObject({ items: [[{ text: "a" }], [{ text: "b" }]] });
  });
  it("bold, italic and links inside text", () => {
    expect(parseInline("a **b** and *c* and [d](https://e.com) f")).toEqual([
      { text: "a " }, { text: "b", bold: true }, { text: " and " }, { text: "c", italic: true }, { text: " and " }, { text: "d", href: "https://e.com" }, { text: " f" }]);
  });
  it("handles Windows line breaks and control characters", () => {
    expect(parseLegal("# A\r\n\r\nB\u0001C\r\n")).toEqual([{ type: "h1", inline: [{ text: "A" }] }, { type: "p", inline: [{ text: "BC" }] }]);
  });
  it("is bounded: a huge document cannot produce unlimited blocks", () => {
    expect(parseLegal(Array.from({ length: 20000 }, (_, i) => `# H${i}`).join("\n\n")).length).toBeLessThanOrEqual(4000);
  });
  it("does not choke on unbalanced or hostile punctuation", () => {
    const hostile = "**".repeat(5000) + "[" .repeat(5000) + "](" .repeat(2000) + "_".repeat(5000);
    expect(() => parseLegal(hostile)).not.toThrow();
  });
  it("empty text gives no blocks", () => { expect(parseLegal("")).toEqual([]); expect(parseLegal("  \n\n ")).toEqual([]); });
});

describe("company formatting", () => {
  it("ABN, ACN", () => { expect(formatAbn("51824753556")).toBe("51 824 753 556"); expect(formatAcn("004085616")).toBe("004 085 616"); expect(formatAbn("odd")).toBe("odd"); });
  it.each([["+61390000000", "03 9000 0000"], ["+61400000000", "0400 000 000"], ["1300000000", "1300 000 000"], ["1800123456", "1800 123 456"], ["131111", "13 11 11"], ["odd", "odd"]])("phone %s reads as %s", (p, out) => expect(formatPhone(p)).toBe(out));
  it("tap-to-call only for stored shapes", () => { expect(telHref("+61390000000")).toBe("tel:+61390000000"); expect(telHref("1300000000")).toBe("tel:1300000000"); expect(telHref("javascript:1")).toBeNull(); expect(telHref("tel:+1")).toBeNull(); });
  it("mail links only for plain addresses", () => { expect(mailHref("a@b.co")).toBe("mailto:a@b.co"); for (const bad of ["a@b", "a b@c.com", "a@b.com,c@d.com", "<a@b.com>", "javascript:1@x.com"]) expect(mailHref(bad), bad).toBeNull(); });
  it("address text", () => { expect(addressText({ line: "1 Example St", suburb: "Melbourne", state: "VIC", postcode: "3000" })).toBe("1 Example St, Melbourne VIC 3000"); expect(addressText({})).toBeNull(); expect(addressText(null)).toBeNull(); });
  it("effective dates mean midnight in Sydney, across daylight saving", () => {
    expect(sydneyMidnightIso("2027-01-20")).toBe("2027-01-19T13:00:00.000Z");   // AEDT, UTC+11
    expect(sydneyMidnightIso("2027-07-01")).toBe("2027-06-30T14:00:00.000Z");   // AEST, UTC+10
    expect(sydneyMidnightIso("2027-02-30")).toBeNull();
    expect(sydneyMidnightIso("tomorrow")).toBeNull();
  });
});

describe("version names typed by the owner", () => {
  it.each([["Version 1", "Version-1"], ["  2026 12  ", "2026-12"], ["v1/final", "v1-final"], ["2026-12-13", "2026-12-13"], ["a  b\\c", "a-b-c"], ["--x--", "x"]])("%j becomes %j", (raw, want) => expect(cleanVersionName(raw)).toBe(want));
  it("never longer than 40 characters", () => expect(cleanVersionName("x".repeat(80)).length).toBe(40));
});
