import { existsSync } from "node:fs";
import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";
import { ensureCertificate, FAKE_PORT, fakeHost, REFRESH_PORT } from "./e2e/records-providers/fake-config.mjs";

// Several dev servers share this machine, so the suite stays off :3000.
const port = Number(process.env.E2E_PORT ?? 3142);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // One worker everywhere: the visibility-toggle spec mutates the org row
  // every other spec reads, and the storage-state cache is written unlocked.
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "on-first-retry",
    // Without passkeys a password sign-in goes straight on, not to the offer
    // of one; passkey-sign-in.spec.ts turns them back on for itself.
    launchOptions: { args: ["--disable-blink-features=WebAuth"] },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Set E2E_BASE_URL to run against a server that is already up; the church
  // records specs then need the three servers below started the same way.
  webServer: process.env.E2E_BASE_URL ? undefined : servers(),
});

function servers(): PlaywrightTestConfig["webServer"] {
  // next start doesn't read .env.local once NODE_ENV is test, so a local run's
  // settings reach it, and the refresh function, through the environment.
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const authority = ensureCertificate();
  // The address guard reaches the fake only in a process whose NODE_ENV is
  // test and which names the fake's host.
  const fake = { NODE_ENV: "test", RECORDS_TEST_PROVIDER_HOST: fakeHost("rock") };
  return [
    {
      // Each request it answers is one line of the job's log.
      command: "node e2e/records-providers/server.mjs",
      url: `https://127.0.0.1:${FAKE_PORT}/__health`,
      ignoreHTTPSErrors: true,
      reuseExistingServer: false,
      stdout: "pipe",
      timeout: 30_000,
    },
    {
      // The nightly refresh's own entry point, outside the stack's edge
      // runtime, which the suite's stack leaves out.
      command:
        "deno run --allow-net --allow-env --lock=deno.lock --frozen supabase/functions/refresh-church-records/index.ts",
      url: `http://127.0.0.1:${REFRESH_PORT}/`,
      reuseExistingServer: false,
      stdout: "pipe",
      timeout: 120_000,
      env: {
        ...fake,
        DENO_NO_PACKAGE_JSON: "1",
        DENO_CERT: authority,
        DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${REFRESH_PORT}`,
        SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      },
    },
    {
      // Built as a deployment builds it; only the server that serves it is a test process.
      command: `npx next build && NODE_ENV=test npx next start -p ${port}`,
      url: baseURL,
      reuseExistingServer: false,
      timeout: 240_000,
      env: {
        RECORDS_TEST_PROVIDER_HOST: fake.RECORDS_TEST_PROVIDER_HOST,
        NODE_EXTRA_CA_CERTS: authority,
        // The Resend SDK's own setting. Nothing answers here, so no spec sends
        // email, whatever key .env.local holds.
        RESEND_BASE_URL: "http://127.0.0.1:9",
      },
    },
  ];
}
