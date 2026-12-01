import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain ESM script without types
import { scan } from "../../scripts/secret-scan.mjs";

const dirs: string[] = [];
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "scan-"));
  dirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

describe("server-only secret scan (build guard)", () => {
  it("passes when secrets are only used in server-only modules", () => {
    const root = project({ "lib/env.ts": `import "server-only";\nexport const k = process.env.SUPABASE_SERVICE_ROLE_KEY;` });
    expect(scan(root)).toEqual([]);
  });
  it("fails when a client component references a secret", () => {
    const root = project({ "components/Bad.tsx": `"use client";\nimport "server-only";\nconst p = process.env.PIN_PEPPER;` });
    expect(scan(root).join()).toMatch(/client component references PIN_PEPPER/);
  });
  it("fails when a module uses a secret without importing server-only", () => {
    const root = project({ "lib/leaky.ts": `export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;` });
    expect(scan(root).join()).toMatch(/does not import "server-only"/);
  });
  it("fails on NEXT_PUBLIC_ exposure, including .env files", () => {
    const root = project({ ".env.local": `${"NEXT_PUBLIC_"}${"PIN_PEPPER"}=oops` });
    expect(scan(root).join()).toMatch(/NEXT_PUBLIC_/);
  });
  it("the real repository is clean", () => {
    expect(scan(join(__dirname, "..", ".."))).toEqual([]);
  });
});
