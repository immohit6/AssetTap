/**
 * Stage 11.1 route audit, automated part: every internal link in the code points at a real page or file, nothing unfinished or
 * developer-facing is shown to customers, and customer wording is Australian English. It cannot judge usability: see docs/ROUTE_AUDIT.md.
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const walk = (dir: string, out: string[] = []): string[] => {
  for (const n of readdirSync(dir)) { if (n === "node_modules" || n.startsWith(".")) continue; const p = join(dir, n); if (statSync(p).isDirectory()) walk(p, out); else out.push(p); }
  return out;
};
const files = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "components"))].filter((f) => /\.tsx?$/.test(f));
const pageFiles = files.filter((f) => /\/(page|route)\.tsx?$/.test(f));
const toPattern = (f: string) => "/" + relative(join(ROOT, "app"), f).replace(/\/(page|route)\.tsx?$/, "").split("/").filter((s) => s && !/^\(.*\)$/.test(s)).join("/");
const patterns = pageFiles.map(toPattern).map((p) => (p === "/" ? "/" : p.replace(/\/$/, "")));
const regexes = patterns.map((p) => new RegExp("^" + p.replace(/\[[^\]]+\]/g, "[^/]+") + "/?$"));
const exists = (href: string) => {
  const path = href.split(/[?#]/)[0]!;
  if (path === "" || existsSync(join(ROOT, "public", path))) return true;
  return regexes.some((r) => r.test(path));
};

describe("internal links", () => {
  it("every literal href in the app points at a real page, route or public file", () => {
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/href=(?:"|\{`|\{")(\/[^"`}$]*)(?:"|`|")/g)) {
        const h = m[1]!;
        if (h.includes("${")) continue;
        if (!exists(h)) bad.push(`${relative(ROOT, f)}: ${h}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

/** Text a customer can read: JSX text between tags and quoted strings with a space in them, excluding imports and obvious code. */
const customerFiles = files.filter((f) => !/design-system|\/platform\//.test(f));
describe("customer-facing wording", () => {
  const lines = customerFiles.flatMap((f) => readFileSync(f, "utf8").split("\n").map((l, i) => ({ f: relative(ROOT, f), n: i + 1, l })));
  const visible = lines.filter(({ l }) => !/^\s*(import|export type|\/\/|\*|\/\*)/.test(l));
  it("has no unfinished placeholders", () => {
    const bad = visible.filter(({ l }) => /(lorem ipsum|coming soon|to be announced|\bTBD\b|\bTODO\b|\bFIXME\b)/i.test(l));
    expect(bad.map((b) => `${b.f}:${b.n}`)).toEqual([]);
  });
  /** The words a person reads on a line: text between tags, and the value of the attributes that become visible or spoken text. */
  const words = (l: string) => [...l.matchAll(/(?<![=-])>([^<>{}]+)</g)].map((m) => m[1]).concat([...l.matchAll(/\b(?:title|label|placeholder|aria-label|description|intro)="([^"]+)"/g)].map((m) => m[1])).join(" ");
  it("shows no developer terms in text a customer reads", () => {
    const bad = visible.filter(({ l }) => /\b(RPC|stack trace|null pointer|undefined|SQL|Postgres|JSON|stripe_|org_id|uuid)\b/.test(words(l)));
    expect(bad.map((b) => `${b.f}:${b.n}: ${b.l.trim().slice(0, 100)}`)).toEqual([]);
  });
  it("uses Australian spelling in visible text", () => {
    const us = /\b(organization|organizations|color|colors|center|centers|behavior|favorite|license|licenses|catalog|canceled|authorize|authorized|recognize|prioritize|summarize|minimize|customize|analyze|gray)\b/i;
    const bad = visible.filter(({ l }) => us.test(words(l)));
    expect(bad.map((b) => `${b.f}:${b.n}: ${b.l.trim().slice(0, 110)}`)).toEqual([]);
  });
});
