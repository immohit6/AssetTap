/**
 * Rehearsal of the production upgrade on a THROWAWAY local database (never a shared or production one).
 * Starts from production's real state (the first five migrations, which is where assettap-prod sits), loads data shaped like
 * production (one organisation, facility, staff member, six assets, a few events and audit entries, one manager), then applies
 * every later migration in filename order exactly as the production rollout will, and checks what survived.
 *
 *   E2E_DATABASE_URL=postgres://postgres@127.0.0.1:54329/postgres node scripts/rehearse-upgrade.mjs
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.E2E_DATABASE_URL;
if (!base) { console.error("Set E2E_DATABASE_URL to a disposable Postgres server."); process.exit(1); }
const PROD_STATE = 5; // assettap-prod has the first five migrations (core_schema .. integrity_patch)
const dbName = `assettap_rehearse_${randomBytes(4).toString("hex")}`;
const admin = new pg.Client({ connectionString: base }); await admin.connect();
await admin.query(`create database ${dbName}`);
const u = new URL(base); u.pathname = `/${dbName}`;
const db = new pg.Client({ connectionString: u.toString() }); await db.connect();
let failed = 0, passed = 0;
const check = (name, ok, detail = "") => { if (ok) passed++; else failed++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : detail); };
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const count = async (t) => Number((await one(`select count(*)::int n from public.${t}`)).n);

try {
  await db.query(readFileSync(join(ROOT, "tests/db/bootstrap.sql"), "utf8"));
  const dir = join(ROOT, "supabase/migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files.slice(0, PROD_STATE)) await db.query(readFileSync(join(dir, f), "utf8"));

  // Production-shaped data (fictional).
  const org = (await one(`insert into public.organizations (name) values ('Production-shaped org') returning id`)).id;
  const fac = (await one(`insert into public.facilities (org_id, name, timezone) values ($1, 'Main site', 'Australia/Sydney') returning id`, [org])).id;
  const user = (await one(`insert into auth.users (id, email) values (gen_random_uuid(), 'owner@example.test') returning id`)).id;
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'owner')`, [user, org]);
  const staff = (await one(`insert into public.staff (org_id, facility_id, display_name, pin_hash) values ($1, $2, 'Pilot Person', $3) returning id`, [org, fac, "a".repeat(64)])).id;
  const ids = [];
  for (let i = 1; i <= 6; i++) {
    ids.push((await one(`insert into public.assets (org_id, facility_id, name, category, short_code, qr_token, status) values ($1,$2,$3,'Phone',$4,$5,$6) returning id`,
      [org, fac, `Phone ${i}`, `PH${String(i).padStart(3, "0")}`, randomBytes(24).toString("hex"), i === 6 ? "faulty" : "available"])).id);
  }
  for (const id of ids) await db.query(`insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type) values ($1,$2,$3,$4,'created')`, [org, fac, id, user]);
  // An old-style ledger row that stored the staff name in the saved response (the privacy migration must scrub it).
  await db.query(`insert into public.asset_events (org_id, facility_id, asset_id, staff_id, type, idempotency_key, response) values ($1,$2,$3,$4,'collected','rehearsal-key-0001',$5)`,
    [org, fac, ids[0], staff, JSON.stringify({ ok: true, action: "collect", staff_name: "Pilot Person" })]);
  for (let i = 0; i < 5; i++) await db.query(`insert into public.audit_log (org_id, facility_id, actor_user_id, action, detail) values ($1,$2,$3,'staff_created','rehearsal')`, [org, fac, user]);

  const before = { orgs: await count("organizations"), facs: await count("facilities"), assets: await count("assets"), events: await count("asset_events"), audit: await count("audit_log"), staff: await count("staff"), members: await count("memberships") };

  // Apply the pending migrations, one by one, as the rollout will.
  const pending = files.slice(PROD_STATE);
  for (const f of pending) {
    const t0 = Date.now();
    try { await db.query(readFileSync(join(dir, f), "utf8")); check(`apply ${f} (${Date.now() - t0} ms)`, true); }
    catch (e) { check(`apply ${f}`, false, e.message); throw new Error("stopped at " + f); }
  }
  check(`applied all ${pending.length} pending migrations`, pending.length === files.length - PROD_STATE, `found ${pending.length}`);

  // What must survive.
  for (const [k, t] of [["orgs", "organizations"], ["facs", "facilities"], ["assets", "assets"], ["events", "asset_events"], ["audit", "audit_log"], ["staff", "staff"], ["members", "memberships"]])
    check(`rows kept: ${t}`, (await count(t)) === before[k], `${before[k]} -> ${await count(t)}`);
  check("manager keeps the owner role", (await one(`select role from public.memberships where user_id = $1`, [user])).role === "owner");
  check("asset statuses unchanged (5 available, 1 faulty)", JSON.stringify((await db.query(`select status, count(*)::int n from public.assets group by 1 order by 1`)).rows) === JSON.stringify([{ status: "available", n: 5 }, { status: "faulty", n: 1 }]));
  // Shift policy (20270111000100): an existing facility keeps exactly its behaviour. New defaults apply only to facilities created afterwards.
  const fac0 = await one(`select due_rule, early_collect_minutes, out_of_shift_policy, overdue_hours from public.facilities where id = $1`, [fac]);
  check("existing facility keeps fixed-hours returns, no early allowance, explicit fixed-hours policy", fac0.due_rule === "hours" && fac0.early_collect_minutes === 0 && fac0.out_of_shift_policy === "fixed_hours" && fac0.overdue_hours === 12, JSON.stringify(fac0));
  check("existing facility did not gain any shifts", (await count("shifts")) === 0);
  // Known, intended consequences.
  const person = await one(`select credential_state, pin_hash is null as no_pin from public.people where id = $1`, [staff]);
  check("existing staff member becomes a legacy credential (needs a new setup code)", person?.credential_state === "legacy");
  check("staff names scrubbed from saved ledger responses", (await count("asset_events where response ? 'staff_name'")) === 0);
  check("the event itself is kept (history intact)", (await count("asset_events where idempotency_key = 'rehearsal-key-0001'")) === 1);
  // Structural safety.
  const noRls = (await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)).rows;
  check("every public table has row-level security", noRls.length === 0, noRls.map((r) => r.relname).join(","));
  const unpinned = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`)).rows;
  check("every security-definer function pins its search_path", unpinned.length === 0, unpinned.map((r) => r.proname).join(","));
  const appWrites = (await db.query(`select table_name, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')`)).rows;
  check("no app role can write to any table directly", appWrites.length === 0, JSON.stringify(appWrites.slice(0, 5)));
  // Staff passkeys (20270112000100): the whole journey on a real server, as the app roles would run it.
  const as = async (role, sub, sql, p = []) => {
    await db.query("begin");
    try {
      await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [sub ?? ""]);
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [sub ? JSON.stringify({ sub }) : ""]);
      await db.query(`set local role ${role}`);
      const r = await db.query(sql, p);
      await db.query("commit");
      return r.rows[0]?.r;
    } catch (e) { await db.query("rollback"); throw e; }
  };
  try {
    const rnd = (n = 32) => randomBytes(n).toString("base64url");
    const pinHash = randomBytes(32).toString("hex");
    const smokeStaff = await as("authenticated", user, `select public.create_staff($1, 'Passkey Smoke', 'smoke-1', $2) as r`, [fac, randomBytes(32).toString("hex")]);
    await db.query(`update public.people set pin_hash = $1, credential_state = 'active', setup_hash = null, setup_expires_at = null where id = (select person_id from public.staff where id = $2)`, [pinHash, smokeStaff]);
    const qr = (await one(`select qr_token from public.assets where id = $1`, [ids[1]])).qr_token;
    const reg = await as("service_role", null, `select public.passkey_register_begin($1, 'smoke-1', $2, 'src:smoke', $3, $4) as r`, [qr, pinHash, rnd(), rnd(16)]);
    check("passkeys: registration starts with Employee ID + PIN", reg?.ok === true, JSON.stringify(reg));
    const wrongPin = await as("service_role", null, `select public.passkey_register_begin($1, 'smoke-1', $2, 'src:smoke2', $3, $4) as r`, [qr, randomBytes(32).toString("hex"), rnd(), rnd(16)]);
    check("passkeys: a wrong PIN cannot start registration", wrongPin?.ok === false && wrongPin?.code === "invalid_pin", JSON.stringify(wrongPin));
    const taken = await as("service_role", null, `select public.passkey_challenge_take($1, 'register', $2, 'src:smoke') as r`, [reg.challenge_id, qr]);
    const credId = rnd(); const pub = rnd(77);
    const fin = await as("service_role", null, `select public.passkey_register_finish($1, $2, $3, 0, array['internal'], 'singleDevice', false, E'My\tphone\n') as r`, [reg.challenge_id, credId, pub]);
    check("passkeys: the public credential is stored and the label is tidied", taken?.ok === true && fin?.ok === true && fin?.passkey?.label === "My phone", JSON.stringify(fin));
    const si = await as("service_role", null, `select public.passkey_signin_begin($1, 'src:smoke3', $2) as r`, [qr, rnd()]);
    const cr = await as("service_role", null, `select public.passkey_signin_credential($1, $2, $3, 'src:smoke3') as r`, [si.challenge_id, qr, credId]);
    const token = rnd();
    const hash = createHash("sha256").update(token).digest("hex");
    const sf = await as("service_role", null, `select public.passkey_signin_finish($1, $2, 1, true, $3, 'src:smoke3') as r`, [si.challenge_id, cr.passkey_id, hash]);
    check("passkeys: sign-in opens a session for the scanned label", si?.ok && cr?.ok && sf?.ok === true, JSON.stringify([si, cr, sf]));
    const look = await as("service_role", null, `select public.passkey_perform_asset_action($1, $2, 'lookup', 'lookup-no-key', 'src:smoke3') as r`, [hash, qr]);
    check("passkeys: the session runs the real collect/return rules", look?.ok === true && look?.state === "available", JSON.stringify(look));
    const other = (await one(`select qr_token from public.assets where id = $1`, [ids[2]])).qr_token;
    const wrongLabel = await as("service_role", null, `select public.passkey_perform_asset_action($1, $2, 'lookup', 'lookup-no-key', 'src:smoke3') as r`, [hash, other]);
    check("passkeys: the session does not work at another label", wrongLabel?.ok === false && wrongLabel?.code === "session_expired", JSON.stringify(wrongLabel));
    const rev = await as("authenticated", user, `select public.revoke_staff_passkeys($1, null) as r`, [smokeStaff]);
    const after = await as("service_role", null, `select public.passkey_perform_asset_action($1, $2, 'lookup', 'lookup-no-key', 'src:smoke3') as r`, [hash, qr]);
    check("passkeys: a manager switches them off and the session stops at once", rev?.revoked === 1 && after?.ok === false, JSON.stringify([rev, after]));
    check("passkeys: the manager's action is in the audit log", (await count(`audit_log where action = 'staff_passkeys_revoked'`)) === 1);
    let appRead = false;
    try { await as("service_role", null, `select count(*) as r from public.staff_passkeys`); appRead = true; } catch { /* expected: no direct access */ }
    check("passkeys: the app role cannot read the table directly", !appRead);
  } catch (e) { check("passkeys smoke test", false, e.message); }
  const ledgers = ["asset_events", "audit_log", "maintenance_records"];
  for (const t of ledgers) {
    if ((await count(t)) > 0) {
      let blocked = false;
      try { await db.query(`delete from public.${t}`); } catch { blocked = true; }
      check(`ledger ${t} cannot be deleted from`, blocked);
    }
    let truncBlocked = false;
    try { await db.query(`truncate public.${t}`); } catch { truncBlocked = true; }
    check(`ledger ${t} cannot be emptied`, truncBlocked);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
} catch (e) {
  failed++; console.log("STOPPED:", e.message);
} finally {
  await db.end(); await admin.query(`drop database ${dbName} with (force)`); await admin.end();
}
process.exit(failed ? 1 : 0);
