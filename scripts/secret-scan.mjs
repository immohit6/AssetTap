// Fails if server-only secrets can reach client code.
// Rules:
//  1. A file containing "use client" must not mention SUPABASE_SERVICE_ROLE_KEY or PIN_PEPPER.
//  2. Any file (outside tests/scripts/docs/e2e and the Playwright config, which are never imported by the app) that mentions them must import "server-only", so the
//     Next.js build itself breaks if it is ever pulled into a client bundle.
//  3. They must never be exposed with a NEXT_PUBLIC_ prefix, anywhere.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const SECRETS = ["SUPABASE_SERVICE_ROLE_KEY", "PIN_PEPPER", "STRIPE_SECRET_KEY", "RESEND_API_KEY"];
const CODE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "coverage"]);

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

export function scan(root) {
  const problems = [];
  for (const file of walk(root)) {
    const rel = file.slice(root.length + 1);
    const isEnvFile = /(^|\/)\.env/.test(rel);
    if (!CODE_EXT.has(extname(file)) && !isEnvFile) continue;
    const text = readFileSync(file, "utf8");
    const mentions = SECRETS.filter((s) => text.includes(s));
    for (const s of SECRETS) {
      if (text.includes(`NEXT_PUBLIC_${s}`)) problems.push(`${rel}: ${s} must never have a NEXT_PUBLIC_ prefix`);
    }
    if (isEnvFile || mentions.length === 0) continue;
    if (/^(tests|scripts|docs|e2e)\//.test(rel) || rel === "playwright.config.ts" || /\.(test|spec)\.[tj]sx?$/.test(rel)) continue;
    if (/^\s*(["'])use client\1/m.test(text)) {
      problems.push(`${rel}: client component references ${mentions.join(", ")}`);
    }
    if (!/import\s+["']server-only["']/.test(text)) {
      problems.push(`${rel}: references ${mentions.join(", ")} but does not import "server-only"`);
    }
  }
  return problems;
}
