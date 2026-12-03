/**
 * Two-step sign-in proof against a STAGING Supabase project (never production). Needs the app built and running against
 * staging (public key only), and a staging manager with NO authenticator yet and the owner or admin role:
 *   STAGING_MANAGER_EMAIL, STAGING_MANAGER_PASSWORD, STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY, STAGING_ORG_ID,
 *   optional APP_BASE. Prints the new authenticator key to ./mfa-secret.txt (keep it out of git; staging only).
 * Checks: forced set-up, wrong/right code, code on every fresh sign-in, and that a password-only token used directly
 * against the database sees nothing and cannot call manager functions.
 */
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";
import { totp } from "./totp.mjs";
const pw = process.env.STAGING_MANAGER_PASSWORD, email = process.env.STAGING_MANAGER_EMAIL;
if (!pw || !email || !process.env.STAGING_SUPABASE_URL || !process.env.STAGING_SUPABASE_ANON_KEY || !process.env.STAGING_ORG_ID) { console.error("Set STAGING_MANAGER_EMAIL, STAGING_MANAGER_PASSWORD, STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY, STAGING_ORG_ID"); process.exit(1); }
const SB = process.env.STAGING_SUPABASE_URL, ANON = process.env.STAGING_SUPABASE_ANON_KEY, B = process.env.APP_BASE ?? "http://localhost:3100";
const b = await chromium.launch();
const res=[]; const ok=(n,c,d="")=>{res.push([c?"PASS":"FAIL",n,d]);console.log(c?"PASS":"FAIL",n,d)};
async function login(ctx){const p=await ctx.newPage(); await p.goto(B+"/login"); await p.getByLabel(/email/i).fill(email); await p.getByLabel(/password/i).fill(pw); await p.getByRole("button",{name:/log in/i}).click(); await p.waitForLoadState("networkidle"); await p.waitForTimeout(1500); return p;}
// 1. first login: owner with no authenticator must be sent to set-up
let ctx = await b.newContext(); let p = await login(ctx);
ok("owner without authenticator is sent to set-up", /\/mfa$/.test(p.url()), p.url());
await p.goto(B+"/manage"); await p.waitForLoadState("networkidle"); ok("manager pages bounce back to set-up", /\/mfa$/.test(p.url()), p.url());
await p.getByRole("button",{name:"Set up authenticator app"}).click();
await p.getByText("Can't scan?").click(); const secret=(await p.getByTestId("mfa-secret").innerText()).trim();
ok("set-up shows QR and key", await p.getByAltText(/QR code/).isVisible() && secret.length>=16);
writeFileSync("./mfa-secret.txt", secret); 
await p.locator("#code").fill("000000"); await p.getByRole("button",{name:"Finish set-up"}).click(); await p.waitForTimeout(2500);
ok("wrong code at set-up is refused", /didn.t work/.test(await p.locator("main").innerText()) && /\/mfa$/.test(p.url()));
await p.locator("#code").fill(totp(secret)); await p.getByRole("button",{name:"Finish set-up"}).click(); await p.waitForURL(/\/manage/,{timeout:20000}).catch(()=>{});
ok("correct code finishes set-up and opens the manager pages", /\/manage$/.test(p.url()), p.url());
// 2. fresh sign-in: needs the code
const ctx2 = await b.newContext(); const p2 = await login(ctx2);
ok("fresh login asks for the code", /\/mfa$/.test(p2.url()) && await p2.getByRole("heading",{name:"Enter your code"}).isVisible());
await p2.goto(B+"/manage/assets"); await p2.waitForLoadState("networkidle"); ok("manager pages bounce to the code step", /\/mfa$/.test(p2.url()), p2.url());
await p2.locator("#code").fill("123456"); await p2.getByRole("button",{name:"Continue"}).click(); await p2.waitForTimeout(2500);
ok("wrong code is refused", /didn.t work/.test(await p2.locator("main").innerText()) && /\/mfa$/.test(p2.url()));
// 3. password-only token straight to the database (skipping the app) gets nothing
const tok = await (await fetch(SB+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:ANON,"content-type":"application/json"},body:JSON.stringify({email,password:pw})})).json();
const h={apikey:ANON,authorization:"Bearer "+tok.access_token,"content-type":"application/json"};
const fac=await (await fetch(SB+"/rest/v1/facilities?select=name",{headers:h})).json();
ok("password-only token: facilities list is empty", Array.isArray(fac)&&fac.length===0, JSON.stringify(fac).slice(0,80));
const w=await fetch(SB+"/rest/v1/rpc/create_facility",{method:"POST",headers:h,body:JSON.stringify({p_org:process.env.STAGING_ORG_ID,p_name:"Sneaky",p_timezone:"Australia/Sydney"})});
ok("password-only token: manager function refused", w.status>=400, "status "+w.status);
// 4. enter the right code -> full access
await p2.waitForTimeout(31000); // a code can only be used once per 30s step
await p2.locator("#code").fill(totp(secret)); await p2.getByRole("button",{name:"Continue"}).click(); await p2.waitForURL(/\/manage/,{timeout:20000}).catch(()=>{});
ok("correct code opens the manager pages", /\/manage$/.test(p2.url()), p2.url());
const t = await p2.locator("main").innerText(); ok("and the data is visible again", /Live board|Sunny Gardens/.test(t+ await p2.locator("body").innerText()));
await b.close(); process.exit(res.some(r=>r[0]==="FAIL")?1:0);
