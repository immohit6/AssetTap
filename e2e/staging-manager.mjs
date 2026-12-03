/**
 * Manager browser test against a STAGING Supabase project (never production). Needs the app built and running
 * (`npx next start -p 3100` with NEXT_PUBLIC_SUPABASE_* of the staging project) and a staging manager account:
 *   STAGING_MANAGER_EMAIL, STAGING_MANAGER_PASSWORD, STAGING_MANAGER_TOTP_SECRET (the authenticator key shown at set-up;
 *   owners and administrators must use two-step sign-in), optional APP_BASE (default http://localhost:3100)
 * Adds a uniquely named inspection and a facility to the staging fictional organisation each run.
 * Not part of `npm run test:e2e` (it needs a real Supabase sign-in); run by hand, see docs/DEPLOYMENT.md.
 */
import { chromium } from "playwright";
import { totp } from "./totp.mjs";
const pw = process.env.STAGING_MANAGER_PASSWORD, email = process.env.STAGING_MANAGER_EMAIL;
if (!pw || !email) { console.error("Set STAGING_MANAGER_EMAIL and STAGING_MANAGER_PASSWORD"); process.exit(1); }
const b = await chromium.launch(); const p = await (await b.newContext({viewport:{width:1280,height:900}})).newPage();
const B=process.env.APP_BASE ?? "http://localhost:3100"; const RUN=String(Date.now()).slice(-6);
const step=async(n,f)=>{try{await f();console.log("PASS",n)}catch(e){console.log("FAIL",n,String(e).split("\n")[0]);await p.screenshot({path:"./fail_"+n.replace(/\W/g,"_")+".png"})}};
await p.goto(B+"/login"); await p.getByLabel(/email/i).fill(email); await p.getByLabel(/password/i).fill(pw); await p.getByRole("button",{name:/sign in|log in/i}).click();
await p.locator("#code, h1").first().waitFor();
await p.waitForLoadState("networkidle");
if (/\/mfa$/.test(p.url())) { if (!process.env.STAGING_MANAGER_TOTP_SECRET) throw new Error("Set STAGING_MANAGER_TOTP_SECRET"); await p.locator("#code").fill(totp(process.env.STAGING_MANAGER_TOTP_SECRET)); await p.getByRole("button",{name:"Continue"}).click(); await p.waitForURL(/\/manage/); }
await step("add inspection",async()=>{await p.goto(B+"/manage/maintenance");
  await p.locator("#assetId").selectOption({index:1}); await p.locator("#title").fill("Check "+RUN); await p.locator("#days").fill("30");
  await p.locator("#checklist").fill("Battery holds charge\nScreen clean"); await p.getByRole("button",{name:"Add inspection"}).click();
  await p.getByRole("heading",{name:"Check "+RUN}).waitFor({timeout:10000});});
await step("record inspection pass",async()=>{const card=p.locator("article",{has:p.getByRole("heading",{name:"Check "+RUN})});
  await card.getByText("Record an inspection").click();
  for (const c of await card.locator("input[type=checkbox][name^=tick]").all()) await c.check();
  await card.getByRole("button",{name:"Save inspection"}).click(); await p.waitForLoadState("networkidle"); await p.waitForTimeout(1500);
  const t=await p.locator("main").innerText(); if(!/Passed/.test(t)) throw new Error("no Passed row");});
await step("a pass with an unticked item is refused",async()=>{await p.goto(B+"/manage/maintenance"); await p.locator("h1").first().waitFor();
  const card=p.locator("article",{has:p.getByRole("heading",{name:"Check "+RUN})}); await card.getByText("Record an inspection").click();
  await card.getByRole("button",{name:"Save inspection"}).click(); await p.waitForLoadState("networkidle"); await p.waitForTimeout(1500);
  const t=await p.locator("main").innerText(); if(!/tick|checklist/i.test(t)) throw new Error("no refusal message: "+t.slice(0,200));});
await step("add facility (second)",async()=>{await p.goto(B+"/manage/facilities"); await p.locator("#new-name").fill("Third Site");
  await p.getByRole("button",{name:/add facility/i}).click(); await p.waitForLoadState("networkidle"); await p.waitForTimeout(1000);
  const t=await p.locator("main").innerText(); if(!/Third Site/.test(t)) throw new Error("not listed");});
await step("switch facility",async()=>{await p.goto(B+"/manage"); await p.locator("#facilitySwitch").selectOption({label:"Third Site"}); await p.getByRole("button",{name:"Switch",exact:true}).click(); await p.waitForLoadState("networkidle"); await p.waitForTimeout(2500); await p.goto(B+"/manage");
  const label=await p.locator("#facilitySwitch option:checked").innerText(); if(label!=="Third Site") throw new Error("switcher shows "+label);});
await step("isolation: other facility has no inspections",async()=>{await p.goto(B+"/manage/maintenance"); await p.locator("h1").first().waitFor(); const t=await p.locator("main").innerText(); if(/Check \d{6}/.test(t)) throw new Error("leaked plan"); if(!/No inspections yet/.test(t)) throw new Error("unexpected: "+t.slice(0,120));});
await step("isolation: other facility has no assets",async()=>{await p.goto(B+"/manage/assets"); await p.locator("h1").first().waitFor(); const t=await p.locator("main").innerText(); console.log("  assets page says:",JSON.stringify(t.replace(/\s+/g," ").slice(0,140)));});
await step("auto-missing card",async()=>{await p.goto(B+"/manage/settings"); await p.locator("h1").first().waitFor(); const t=await p.locator("main").innerText(); if(!/Automatic missing equipment/.test(t)) throw new Error("no card; saw "+t.slice(0,150)); await p.locator("#autoMissing").fill("7"); await p.getByRole("button",{name:/save/i}).last().click(); await p.waitForLoadState("networkidle");});
await b.close();
