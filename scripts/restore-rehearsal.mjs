/**
 * Disaster-recovery rehearsal on a THROWAWAY local database (never shared or production).
 * Builds a database from every migration, loads production-shaped data, takes a backup (pg_dump), restores it into a brand-new database
 * (pg_restore), then proves the restored copy is the same: row counts, a content fingerprint of the ledgers, and that the protections
 * (append-only triggers, row security, function privileges) survived. Prints the measured backup and restore times.
 *
 *   E2E_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/restore-rehearsal.mjs
 */
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.E2E_DATABASE_URL;
if (!base) { console.error("Set E2E_DATABASE_URL to a disposable Postgres server."); process.exit(1); }
const tag = randomBytes(4).toString("hex"); const src = `assettap_dr_src_${tag}`; const dst = `assettap_dr_dst_${tag}`;
const dump = join(tmpdir(), `${src}.dump`);
const urlFor = (name) => { const u = new URL(base); u.pathname = `/${name}`; return u.toString(); };
const admin = new pg.Client({ connectionString: base }); await admin.connect();
let failed = 0; const check = (name, ok, detail = "") => { if (!ok) failed++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : detail); };
const ms = (t) => `${Date.now() - t} ms`;

try {
  await admin.query(`create database ${src}`);
  const a = new pg.Client({ connectionString: urlFor(src) }); await a.connect();
  await a.query(readFileSync(join(ROOT, "tests/db/bootstrap.sql"), "utf8"));
  const dir = join(ROOT, "supabase/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await a.query(readFileSync(join(dir, f), "utf8"));

  // Production-shaped volume (fictional): 20 organisations, 5 facilities each, 8 assets each (800 assets), 12,000 ledger events, 2,400 audit rows.
  const t0 = Date.now();
  await a.query(`
    insert into auth.users (id, email) select gen_random_uuid(), 'u' || g || '@example.test' from generate_series(1, 20) g;
    insert into public.organizations (name) select 'Org ' || g from generate_series(1, 20) g;
    insert into public.facilities (org_id, name, timezone) select o.id, 'Site ' || f, 'Australia/Sydney' from public.organizations o, generate_series(1, 5) f;
    insert into public.assets (org_id, facility_id, name, category, short_code, qr_token, status)
      select f.org_id, f.id, 'Phone ' || g, 'Phone', 'P' || lpad(g::text, 3, '0'), md5(random()::text || clock_timestamp()::text) || md5(random()::text), 'available'
      from public.facilities f, generate_series(1, 8) g;
    insert into public.asset_events (org_id, facility_id, asset_id, type)
      select a.org_id, a.facility_id, a.id, 'created' from public.assets a;
    insert into public.asset_events (org_id, facility_id, asset_id, type)
      select a.org_id, a.facility_id, a.id, 'collected' from public.assets a, generate_series(1, 14) g;
    insert into public.audit_log (org_id, facility_id, actor_user_id, action, detail)
      select a.org_id, a.facility_id, (select id from auth.users limit 1), 'staff_created', 'rehearsal' from public.assets a, generate_series(1, 3);
  `);
  console.log(`loaded data in ${ms(t0)}`);
  const tables = ["organizations", "facilities", "assets", "asset_events", "audit_log", "platform_audit_log", "system_controls", "plans", "features"];
  const fingerprint = async (c) => { const o = {}; for (const t of tables) o[t] = Number((await c.query(`select count(*)::int n from public.${t}`)).rows[0].n);
    o.ledger_hash = (await c.query(`select md5(string_agg(id::text || type, ',' order by id)) h from public.asset_events`)).rows[0].h;
    o.asset_hash = (await c.query(`select md5(string_agg(id::text || short_code || status, ',' order by id)) h from public.assets`)).rows[0].h; return o; };
  const before = await fingerprint(a);
  console.log("source:", JSON.stringify(before));
  await a.end();

  const t1 = Date.now();
  execFileSync("pg_dump", ["-Fc", "-f", dump, urlFor(src)], { stdio: "inherit" });
  const backupMs = Date.now() - t1; const size = statSync(dump).size;
  console.log(`BACKUP: ${backupMs} ms, ${(size / 1024 / 1024).toFixed(1)} MB`);

  await admin.query(`create database ${dst}`);
  const t2 = Date.now();
  try { execFileSync("pg_restore", ["--no-owner", "-d", urlFor(dst), dump], { stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { const msg = String(e.stderr || e.message); if (!/errors ignored on restore/.test(msg)) { console.log("restore stderr:", msg.slice(0, 600)); } }
  const restoreMs = Date.now() - t2;
  console.log(`RESTORE: ${restoreMs} ms`);

  const b = new pg.Client({ connectionString: urlFor(dst) }); await b.connect();
  const after = await fingerprint(b);
  check("row counts and content fingerprints match the source", JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after));
  const trig = (await b.query(`select count(*)::int n from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname in ('asset_events','audit_log','platform_audit_log','job_runs','system_control_changes') and not t.tgisinternal`)).rows[0].n;
  check("append-only triggers survived the restore", trig >= 8, `found ${trig}`);
  await b.query(`select set_config('request.jwt.claims','{}',true)`);
  let blocked = false; try { await b.query(`update public.asset_events set type = 'created' where id = (select min(id) from public.asset_events)`); } catch { blocked = true; }
  check("the restored ledger still refuses edits", blocked);
  const rls = (await b.query(`select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)).rows[0].n;
  check("every public table still has row security on", rls === 0, `${rls} without`);
  const anon = (await b.query(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')`)).rows[0].n;
  check("anonymous visitors still cannot run any function", anon === 0, `${anon} callable`);
  await b.end();
  console.log(`\nRTO sample (restore of this data set): ${(restoreMs / 1000).toFixed(1)} s; backup ${(backupMs / 1000).toFixed(1)} s; dump ${(size / 1024 / 1024).toFixed(1)} MB`);
} finally {
  rmSync(dump, { force: true });
  await admin.query(`drop database if exists ${dst}`).catch(() => {}); await admin.query(`drop database if exists ${src}`).catch(() => {});
  await admin.end();
}
console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll restore checks passed");
process.exit(failed ? 1 : 0);
