// Guards the "additive, forward-only migrations" rule (CLAUDE.md rule 4).
//  - file names are `<14-digit version>_<snake_name>.sql`, versions unique
//  - no destructive statements: DROP TABLE / SCHEMA / DATABASE / ROLE, DROP COLUMN, TRUNCATE statements,
//    DELETE FROM without WHERE
//  - an existing migration is never edited, renamed or deleted (checked against a base branch in CI)
// Replacing objects (create or replace, drop constraint/trigger/policy/index) is allowed: it is how fixes ship.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const NAME = /^\d{14}_[a-z0-9_]+\.sql$/;

const stripSql = (sql) => sql
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/--[^\n]*/g, " ")
  .replace(/'(?:[^']|'')*'/g, "''");   // function bodies are kept on purpose: destructive code inside them counts too

export function lintSql(file, sql) {
  const problems = [];
  const text = stripSql(sql);
  const rules = [
    [/\bdrop\s+table\b/i, "DROP TABLE"],
    [/\bdrop\s+schema\b/i, "DROP SCHEMA"],
    [/\bdrop\s+database\b/i, "DROP DATABASE"],
    [/\bdrop\s+role\b/i, "DROP ROLE"],
    [/\balter\s+table\b[^;]*\bdrop\s+column\b/i, "DROP COLUMN"],
    [/(^|;)\s*truncate\b/i, "TRUNCATE"],
  ];
  for (const [re, label] of rules) if (re.test(text)) problems.push(`${file}: contains ${label} (migrations must be additive)`);
  for (const stmt of text.split(";")) {
    if (/^\s*delete\s+from\b/i.test(stmt) && !/\bwhere\b/i.test(stmt)) problems.push(`${file}: DELETE FROM without WHERE`);
  }
  return problems;
}

export function lintMigrations(dir) {
  const problems = [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const seen = new Set();
  for (const f of files) {
    if (!NAME.test(f)) problems.push(`${f}: name must look like 20261203000100_what_it_does.sql`);
    const version = f.slice(0, 14);
    if (seen.has(version)) problems.push(`${f}: duplicate migration version ${version}`);
    seen.add(version);
    problems.push(...lintSql(f, readFileSync(join(dir, f), "utf8")));
  }
  return problems;
}

/** `git diff --name-status` lines for supabase/migrations: anything except Added means an applied file changed. */
export function changedAppliedMigrations(nameStatus) {
  return nameStatus.split("\n").map((l) => l.trim()).filter(Boolean)
    .filter((l) => !/^A\s/.test(l))
    .map((l) => `${l.split(/\s+/).slice(1).join(" -> ")}: an existing migration was ${l.startsWith("D") ? "deleted" : l.startsWith("R") ? "renamed" : "edited"}; add a new migration instead`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = join(process.cwd(), "supabase", "migrations");
  const problems = lintMigrations(dir);
  const base = process.env.MIGRATION_BASE_REF;
  if (base) {
    const out = execFileSync("git", ["diff", "--name-status", `${base}...HEAD`, "--", "supabase/migrations"], { encoding: "utf8" });
    problems.push(...changedAppliedMigrations(out));
  }
  if (problems.length) { console.error("Migration check FAILED:\n" + problems.map((p) => `  - ${p}`).join("\n")); process.exit(1); }
  console.log("Migration check passed.");
}
