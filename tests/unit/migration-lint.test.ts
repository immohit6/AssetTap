import { describe, expect, it } from "vitest";
import { join } from "node:path";
// @ts-expect-error plain ESM script without types
import { changedAppliedMigrations, lintMigrations, lintSql } from "../../scripts/migration-lint.mjs";

describe("migration lint", () => {
  it("passes the repository's real migrations", () => {
    expect(lintMigrations(join(__dirname, "..", "..", "supabase", "migrations"))).toEqual([]);
  });
  it("flags destructive statements", () => {
    for (const sql of ["drop table public.staff;", "alter table public.staff drop column name;", "truncate public.assets;", "delete from public.staff;", "drop schema public cascade;"]) {
      expect(lintSql("x.sql", sql).length, sql).toBeGreaterThan(0);
    }
  });
  it("allows ordinary fixes and ignores comments, strings and trigger timing", () => {
    for (const sql of [
      "create or replace function f() returns int language sql as $$ select 1 $$;",
      "alter table t drop constraint c;",
      "drop trigger if exists x on public.t;",
      "delete from public.pin_attempts where created_at < now();",
      "-- drop table old;\nselect 'drop table in a string';",
      "create trigger x before truncate on public.t for each statement execute function f();",
    ]) expect(lintSql("x.sql", sql), sql).toEqual([]);
  });
  it("flags an edited, renamed or deleted existing migration but not a new one", () => {
    expect(changedAppliedMigrations("A\tsupabase/migrations/20270101000100_new.sql")).toEqual([]);
    expect(changedAppliedMigrations("M\tsupabase/migrations/20261201000100_core_schema.sql\nD\tsupabase/migrations/a.sql\nR100\ta\tb")).toHaveLength(3);
  });
});
