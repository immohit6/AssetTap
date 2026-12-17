import { defineConfig } from "@playwright/test";

const APP_PORT = 3400;
const STUB_PORT = Number(process.env.E2E_STUB_PORT ?? 54399);
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const tablet = { viewport: { width: 820, height: 1180 }, hasTouch: true };
const desktop = { viewport: { width: 1280, height: 800 } };

/**
 * Browser tests run against the production build (`npm run build` first) on a throw-away Postgres.
 * See e2e/stack.mjs. Needs E2E_DATABASE_URL.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://127.0.0.1:${APP_PORT}`, trace: "off", launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {} },
  projects: [
    { name: "phone", use: { ...phone } },
    { name: "tablet", use: { ...tablet } },
    { name: "desktop", use: { ...desktop } },
    // Opt-in: needs `npx playwright install firefox webkit` on a machine that is allowed to download them (CI does). Not run in the build sandbox.
    ...(process.env.E2E_ALL_BROWSERS ? [
      { name: "firefox-desktop", use: { browserName: "firefox" as const, ...desktop } },
      { name: "webkit-desktop", use: { browserName: "webkit" as const, ...desktop } },
      { name: "webkit-phone", use: { browserName: "webkit" as const, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    ] : []),
  ],
  webServer: [
    { command: "node e2e/stack.mjs", url: `http://127.0.0.1:${STUB_PORT}/__health`, reuseExistingServer: false, timeout: 120_000, stdout: "pipe" },
    {
      command: `npx next start -p ${APP_PORT} -H 127.0.0.1`,
      url: `http://127.0.0.1:${APP_PORT}/robots.txt`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${STUB_PORT}`,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-anon-key",
        SUPABASE_SERVICE_ROLE_KEY: "e2e-service-key",
        PIN_PEPPER: "e2e-pepper-0123456789abcdef0123456789",
        APP_URL: `http://127.0.0.1:${APP_PORT}`,
        NODE_ENV: "production",
      },
    },
  ],
});
