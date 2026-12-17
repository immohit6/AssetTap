/**
 * Test stack for the browser tests: a throw-away database on a real Postgres server (the repository's own
 * migrations) plus a tiny stand-in for Supabase's REST layer, so the real, built app can run against it.
 *
 *   E2E_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres   (a server where creating databases is fine;
 *                                                                    never a shared or production one)
 *
 * It only answers `POST /rest/v1/rpc/<function>` for functions in the `public` schema, as the service role,
 * which is all the staff pages (QR flow and shared tablet) use. Manager pages need real Supabase sign-in and
 * are covered once a staging project exists (M1.6).
 */
import http from "node:http";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.E2E_STUB_PORT ?? 54399);
const PEPPER = "e2e-pepper-0123456789abcdef0123456789";
const baseUrl = process.env.E2E_DATABASE_URL;
if (!baseUrl) {
  console.error("Set E2E_DATABASE_URL to a Postgres server where creating a throw-away database is fine.");
  process.exit(1);
}

const pinHash = (orgId, ref, pin) => createHmac("sha256", PEPPER).update(`pin:v1:${orgId}:${ref.toLowerCase()}:${pin}`).digest("hex");
const setupHash = (orgId, ref, code) => createHmac("sha256", PEPPER).update(`setup:v1:${orgId}:${ref.toLowerCase()}:${code}`).digest("hex");
const badgeHash = (orgId, badge) => createHmac("sha256", PEPPER).update(`badge:v1:${orgId}:${badge}`).digest("hex");
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

const dbName = `assettap_e2e_${randomBytes(4).toString("hex")}`;
const admin = new pg.Client({ connectionString: baseUrl });
await admin.connect();
await admin.query(`create database ${dbName}`);
const u = new URL(baseUrl);
u.pathname = `/${dbName}`;
const pool = new pg.Pool({ connectionString: u.toString(), max: 10 });
pool.on("error", () => {});

await pool.query(readFileSync(join(ROOT, "tests/db/bootstrap.sql"), "utf8"));
const dir = join(ROOT, "supabase/migrations");
for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pool.query(readFileSync(join(dir, f), "utf8"));

const one = async (sql, p = []) => (await pool.query(sql, p)).rows[0];
const orgId = (await one(`insert into public.organizations (name) values ('E2E Aged Care') returning id`)).id;
const facilityId = (await one(`insert into public.facilities (org_id, name, timezone) values ($1, 'Sunrise Lodge', 'Australia/Melbourne') returning id`, [orgId])).id;
const PEOPLE = { alice: ["Alice Nguyen", "alice0001", "482915"], bob: ["Bob Smith", "bob00002", "718264"] };
const staff = {};
for (const [k, [name, ref, pin]] of Object.entries(PEOPLE)) {
  const person = await one(`insert into public.people (org_id, employee_ref, credential_state, pin_hash, pin_set_at) values ($1,$2,'active',$3, now()) returning id`, [orgId, ref, pinHash(orgId, ref, pin)]);
  await pool.query(`insert into public.staff (org_id, facility_id, display_name, person_id) values ($1,$2,$3,$4)`, [orgId, facilityId, name, person.id]);
  staff[k] = { name, ref, pin };
}
const kioskId = (await one(`insert into public.kiosks (org_id, facility_id, name) values ($1,$2,'Ward tablet') returning id`, [orgId, facilityId])).id;
const kioskToken = randomBytes(32).toString("hex");
await pool.query(`update public.kiosks set token_hash = $2, enrolled_at = now() where id = $1`, [kioskId, sha256(kioskToken)]);

let n = 0;
async function newAsset(name) {
  n += 1;
  const code = `E2E${String(Date.now() % 1_000_000).padStart(6, "0")}${n}`.slice(0, 12);
  return one(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1,$2,$3,$4, public._new_qr_token()) returning id, qr_token as qr`, [orgId, facilityId, name, code]);
}

let people = 0;
/** A new person who has not set a PIN yet, with a manager-issued setup code. */
async function newPerson(name, code, pin) {
  people += 1;
  const ref = `newbie${Date.now() % 100000}${people}`;
  const person = pin
    ? await one(`insert into public.people (org_id, employee_ref, credential_state, pin_hash, pin_set_at) values ($1,$2,'active',$3, now()) returning id`, [orgId, ref, pinHash(orgId, ref, pin)])
    : await one(`insert into public.people (org_id, employee_ref, credential_state, setup_hash, setup_expires_at) values ($1,$2,'setup_pending',$3, now() + interval '7 days') returning id`, [orgId, ref, setupHash(orgId, ref, code)]);
  await pool.query(`insert into public.staff (org_id, facility_id, display_name, person_id) values ($1,$2,$3,$4)`, [orgId, facilityId, name, person.id]);
  return { ref };
}

writeFileSync(join(ROOT, "e2e/.fixture.json"), JSON.stringify({ orgId, facilityId, staff, kioskToken, pepper: PEPPER }, null, 2));

const sigCache = new Map();
async function signature(fn) {
  if (!sigCache.has(fn)) {
    const r = await pool.query(
      `select p.proargnames as names, array(select format_type(t, null) from unnest(p.proargtypes) t) as types
         from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = $1 limit 1`, [fn]);
    sigCache.set(fn, r.rows[0] ?? null);
  }
  return sigCache.get(fn);
}

async function rpc(fn, body) {
  if (!/^[a-z_][a-z0-9_]*$/.test(fn)) return [404, { message: "not found" }];
  const sig = await signature(fn);
  if (!sig) return [404, { message: "not found" }];
  const args = (sig.names ?? []).map((name, i) => {
    const t = sig.types[i];
    return `${name} => ${t === "jsonb" ? `($1::jsonb->'${name}')` : `($1::jsonb->>'${name}')::${t}`}`;
  }).join(", ");
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role service_role");
    const r = await c.query(`select to_jsonb(public.${fn}(${args})) as r`, args ? [JSON.stringify(body)] : []);
    await c.query("commit");
    return [200, r.rows[0].r];
  } catch (e) {
    await c.query("rollback").catch(() => {});
    // Only the database error CODE goes back (never the database's own message text), so nothing internal is echoed to a caller.
    return [400, { code: typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code) ? e.code : "XX000", message: "Request failed" }];
  } finally { c.release(); }
}

const readBody = (req) => new Promise((res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => res(b)); });
const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/__health") return send(res, 200, { ok: true });
    // Test-only helpers (this server only ever runs beside the tests).
    if (req.method === "POST" && url.pathname === "/__asset") {
      const { name } = JSON.parse((await readBody(req)) || "{}");
      return send(res, 200, await newAsset(String(name ?? "Test phone").slice(0, 100)));
    }
    if (req.method === "POST" && url.pathname === "/__person") {
      const { name, code, pin } = JSON.parse((await readBody(req)) || "{}");
      return send(res, 200, await newPerson(String(name ?? "New Person").slice(0, 60), String(code), pin ? String(pin) : undefined));
    }
    if (req.method === "POST" && url.pathname === "/__dock") {
      // Sets up equipment allocation for one test: a fresh PCA with a PIN and a pool holding one phone for PCAs. `off` removes it again.
      const { off, tag } = JSON.parse((await readBody(req)) || "{}");
      if (off) {
        const c = await pool.connect();
        try {
          await c.query(`set session_replication_role = replica`);
          await c.query(`delete from public.dock_events where org_id = $1`, [orgId]);
          await c.query(`delete from public.equipment_reservations where org_id = $1`, [orgId]);
          await c.query(`delete from public.allocation_subjects where asset_id in (select id from public.assets where org_id = $1)`, [orgId]);
          await c.query(`delete from public.asset_allocations where org_id = $1`, [orgId]);
          await c.query(`delete from public.pool_roles where pool_id in (select id from public.allocation_pools where org_id = $1)`, [orgId]);
          await c.query(`delete from public.allocation_pools where org_id = $1`, [orgId]);
        } finally { await c.query(`reset session_replication_role`).catch(() => {}); c.release(); }
        return send(res, 200, { ok: true });
      }
      await pool.query(`select public._install_job_roles($1)`, [orgId]);
      const pca = (await one(`select id from public.job_roles where org_id = $1 and key = 'pca'`, [orgId])).id;
      const p = await one(`insert into public.allocation_pools (org_id, facility_id, name) values ($1, $2, $3) returning id`, [orgId, facilityId, `E2E pool ${tag}`]);
      await pool.query(`insert into public.pool_roles (pool_id, role_id) values ($1, $2)`, [p.id, pca]);
      const asset = await newAsset(`E2E dock phone ${tag}`);
      await pool.query(`update public.assets set extension = $2 where id = $1`, [asset.id, `9${String(Date.now() % 1000).padStart(3, "0")}`]);
      await pool.query(`insert into public.asset_allocations (asset_id, org_id, facility_id, mode, pool_id) values ($1, $2, $3, 'pool', $4)`, [asset.id, orgId, facilityId, p.id]);
      const who = await newPerson("Pat Pca", "ABCD2345", "739154");
      await pool.query(`insert into public.staff_job_roles (org_id, staff_id, role_id, assignment) select $1, s.id, $3, 'primary' from public.staff s join public.people pe on pe.id = s.person_id where pe.org_id = $1 and pe.employee_ref = $2`, [orgId, who.ref, pca]);
      return send(res, 200, { ok: true, ref: who.ref, pin: "739154", phone: asset });
    }
    if (req.method === "POST" && url.pathname === "/__shifts") {
      // Two shifts overlapping right now (a handover), under the end-of-shift rule. `off` goes back to the hours rule.
      const { off } = JSON.parse((await readBody(req)) || "{}");
      if (off) {
        await pool.query(`delete from public.shifts where facility_id = $1`, [facilityId]);
        await pool.query(`update public.facilities set due_rule = 'hours', double_shift_pairs = default where id = $1`, [facilityId]);
        return send(res, 200, { ok: true });
      }
      const local = (min) => new Intl.DateTimeFormat("en-GB", { timeZone: "Australia/Melbourne", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(Date.now() + min * 60000));
      await pool.query(`delete from public.shifts where facility_id = $1`, [facilityId]);
      await pool.query(`insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) values ($1, $2, 'Outgoing', $3, $4), ($1, $2, 'Incoming', $5, $6)`,
        [orgId, facilityId, local(-120), local(30), local(-5), local(480)]);
      // The test's custom shift names replace the usual schedule and need their own approved pair.
      await pool.query(`update public.facilities set due_rule = 'end_of_shift', double_shift_pairs = $2::jsonb where id = $1`,
        [facilityId, JSON.stringify([["Outgoing", "Incoming"]])]);
      return send(res, 200, { ok: true, outgoingEnds: local(30), incomingEnds: local(480) });
    }
    if (req.method === "POST" && url.pathname === "/__badge") {
      // Switch badge sign-in on for the facility and (optionally) give a person a badge. `badge` must already be normalised (upper-case hex).
      const { who, badge } = JSON.parse((await readBody(req)) || "{}");
      const ref = staff[who]?.ref;
      await pool.query(`update public.facilities set badge_signin = true where id = $1`, [facilityId]);
      if (ref && badge) await pool.query(`update public.people set badge_hash = $3, badge_set_at = now() where org_id = $1 and lower(employee_ref) = lower($2)`, [orgId, String(ref), badgeHash(orgId, String(badge))]);
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET" && url.pathname === "/__asset") {
      const r = await one(
        `select a.status, (select count(*)::int from public.custody c where c.asset_id = a.id and c.returned_at is null) as open,
                coalesce((select json_agg(e.type order by e.created_at, e.id) from public.asset_events e where e.asset_id = a.id), '[]') as events
           from public.assets a where a.id = $1`, [url.searchParams.get("id")]);
      return send(res, 200, r);
    }
    const m = /^\/rest\/v1\/rpc\/([a-z_0-9]+)$/.exec(url.pathname);
    if (req.method === "POST" && m) {
      const [code, body] = await rpc(m[1], JSON.parse((await readBody(req)) || "{}"));
      return send(res, code, body);
    }
    return send(res, 404, { message: "not found" });
  } catch (e) {
    return send(res, 500, { message: String(e?.message ?? e) });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`e2e stack ready on ${PORT} (database ${dbName})`));

async function stop() {
  server.close();
  await pool.end().catch(() => {});
  await admin.query(`drop database if exists ${dbName} with (force)`).catch(() => {});
  await admin.end().catch(() => {});
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
