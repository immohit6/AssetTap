/**
 * Load test of the staff collect / return path on a THROWAWAY local Postgres (never staging, never production).
 *   E2E_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/load-test.mjs [levels, default 10,50,100,500,1000]
 * Why this shape: k6 is not installed here and installing it is not possible, so this uses Node with the `pg` driver already in the project (no new dependency).
 * It exercises the real migrations and the real `perform_asset_action` function, through a connection pool of 20 (similar to a pooled
 * production database), so a "virtual user" waits for a connection exactly as it would in production. Times are response times (wait + work).
 * It does NOT measure the web layer or network (see the HTTP part of docs/PERFORMANCE_REPORT.md) and one machine is not production hardware.
 */
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.E2E_DATABASE_URL;
if (!base) { console.error("Set E2E_DATABASE_URL to a disposable Postgres server."); process.exit(1); }
const levels = (process.argv[2] ?? "10,50,100,500,1000").split(",").map(Number);
const POOL = Number(process.env.LOAD_POOL ?? 20);
const PEPPER = "load-pepper-0123456789abcdef0123456789";
const hash = (org, ref, pin) => createHmac("sha256", PEPPER).update(`pin:v1:${org}:${ref.toLowerCase()}:${pin}`).digest("hex");

const dbName = `assettap_load_${randomBytes(4).toString("hex")}`;
const admin = new pg.Client({ connectionString: base }); await admin.connect();
await admin.query(`create database ${dbName}`);
const u = new URL(base); u.pathname = `/${dbName}`;
const pool = new pg.Pool({ connectionString: u.toString(), max: POOL }); pool.on("error", () => {});
const one = async (sql, p = []) => (await pool.query(sql, p)).rows[0];
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0; };

async function act(org, who, action, qr) {
  const t0 = performance.now();
  const c = await pool.connect();
  try {
    await c.query("begin"); await c.query("set local role service_role");
    const r = await c.query(`select public.perform_asset_action($1, $2, $3, $4, $5, $6) as r`, [action, who.ref, hash(org, who.ref, who.pin), randomBytes(8).toString("hex"), `src:${who.ref}`, qr]);
    await c.query("commit");
    return { ms: performance.now() - t0, r: r.rows[0].r };
  } catch (e) { await c.query("rollback").catch(() => {}); return { ms: performance.now() - t0, error: String(e.message).slice(0, 80) }; }
  finally { c.release(); }
}

let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; console.log(ok ? "  PASS" : "  FAIL", name, ok ? "" : detail); };

try {
  await pool.query(readFileSync(join(ROOT, "tests/db/bootstrap.sql"), "utf8"));
  const dir = join(ROOT, "supabase/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pool.query(readFileSync(join(dir, f), "utf8"));
  const org = (await one(`insert into public.organizations (name) values ('Load Org') returning id`)).id;
  await pool.query(`insert into public.org_billing (org_id, plan_key, status, pilot_approved_at) values ($1, 'pilot', 'active', now()) on conflict (org_id) do nothing`, [org]);
  const fac = (await one(`insert into public.facilities (org_id, name) values ($1, 'Load Facility') returning id`, [org])).id;
  const max = Math.max(...levels);
  // people, staff and assets in bulk
  await pool.query(`insert into public.people (org_id, employee_ref, credential_state, pin_hash, pin_set_at)
    select $1, 'load-' || g, 'active', null, now() from generate_series(1, $2) g`, [org, max]);
  const people = (await pool.query(`select id, employee_ref from public.people where org_id = $1 order by employee_ref`, [org])).rows;
  for (const p of people) await pool.query(`update public.people set pin_hash = $1 where id = $2`, [hash(org, p.employee_ref, "123456"), p.id]);
  await pool.query(`insert into public.staff (org_id, facility_id, display_name, person_id) select $1, $2, 'Staff ' || employee_ref, id from public.people where org_id = $1`, [org, fac]);
  await pool.query(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) select $1, $2, 'Asset ' || g, 'L' || lpad(g::text, 5, '0'), public._new_qr_token() from generate_series(1, $3) g`, [org, fac, max + 1]);
  const people2 = people.map((p) => ({ ref: p.employee_ref, pin: "123456" }));
  const assets = (await pool.query(`select qr_token from public.assets where facility_id = $1 order by short_code`, [fac])).rows.map((r) => r.qr_token);
  console.log(`Local Postgres, pool of ${POOL} connections, ${max} staff and ${max + 1} assets seeded.\n`);

  const summary = [];
  for (const n of levels) {
    console.log(`== ${n} concurrent users: each collects their own item then returns it ==`);
    const t0 = performance.now();
    const results = await Promise.all(people2.slice(0, n).map(async (who, i) => {
      const a = await act(org, who, "collect", assets[i]);
      const b = await act(org, who, "return", assets[i]);
      return [a, b];
    }));
    const wall = (performance.now() - t0) / 1000;
    const calls = results.flat();
    const lat = calls.map((c) => c.ms);
    const bad = calls.filter((c) => c.error || !c.r?.ok);
    const rate = (bad.length / calls.length) * 100;
    console.log(`  ${calls.length} calls in ${wall.toFixed(1)} s (${(calls.length / wall).toFixed(0)} per second); response time p50 ${pct(lat, 50).toFixed(0)} ms, p95 ${pct(lat, 95).toFixed(0)} ms, p99 ${pct(lat, 99).toFixed(0)} ms, max ${Math.max(...lat).toFixed(0)} ms; failed ${rate.toFixed(2)}%`);
    if (bad[0]) console.log("  first failure:", JSON.stringify(bad[0]).slice(0, 160));
    const dup = (await one(`select count(*)::int n from (select asset_id from public.custody where returned_at is null group by 1 having count(*) > 1) x`)).n;
    const open = (await one(`select count(*)::int n from public.custody where returned_at is null`)).n;
    check(`no item held by two people (duplicate allocations: ${dup})`, dup === 0);
    check(`every item was returned (still out: ${open})`, open === 0);
    check(`failed under 0.1% (${rate.toFixed(2)}%)`, rate < 0.1);
    summary.push({ n, calls: calls.length, perSec: Math.round(calls.length / wall), p50: Math.round(pct(lat, 50)), p95: Math.round(pct(lat, 95)), p99: Math.round(pct(lat, 99)), failedPct: Number(rate.toFixed(2)) });
  }

  console.log(`\n== contention: ${max} users all try to collect the SAME item at once ==`);
  const t1 = performance.now();
  const rs = await Promise.all(people2.slice(0, max).map((who) => act(org, who, "collect", assets[max])));
  const wins = rs.filter((r) => r.r?.ok).length, errs = rs.filter((r) => r.error).length;
  console.log(`  ${rs.length} attempts in ${((performance.now() - t1) / 1000).toFixed(1)} s; winners ${wins}; database errors ${errs}; p95 ${pct(rs.map((r) => r.ms), 95).toFixed(0)} ms`);
  check("exactly one winner", wins === 1, `winners ${wins}`);
  check("no database errors", errs === 0, `errors ${errs}`);
  check("one open holder and one collect event", (await one(`select count(*)::int n from public.custody where returned_at is null`)).n === 1 && (await one(`select count(*)::int n from public.asset_events where type = 'collected'`)).n === (max * 0) + (await one(`select count(*)::int n from public.asset_events where type = 'returned'`)).n + 1);
  console.log("\nSUMMARY " + JSON.stringify(summary));
} finally {
  await pool.end().catch(() => {});
  await admin.query(`drop database if exists ${dbName} with (force)`).catch(() => {});
  await admin.end();
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
