import { execFileSync } from "node:child_process";
import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PASSWORD, PERSONAS } from "./fixtures/personas";

// Two people the spec creates through the stack's own Postgres container and
// removes again. Each browser gets Chromium's own stand-in for a password app,
// which says yes to every request.
test.describe.configure({ mode: "serial" });
test.use({ launchOptions: { args: [] } });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const PERRY = { id: "0e2e0000-0000-4000-8000-000000000801", email: "perry.passkey.e2e@example.test", first: "Perry" };
const NOOR = { id: "0e2e0000-0000-4000-8000-000000000802", email: "noor.passkey.e2e@example.test", first: "Noor" };
const PEOPLE = [PERRY, NOOR];
const OFFER = "Sign in with a passkey next time.";

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-At", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

const DROP_SQL = `
  delete from auth.users where id in (${PEOPLE.map((p) => `'${p.id}'`).join(",")});
  delete from public.access_requests where email in (${PEOPLE.map((p) => `'${p.email}'`).join(",")});`;

test.beforeAll(() => {
  sql(DROP_SQL);
  const org = sql(`select org_id from public.profiles where email = '${PERSONAS.admin.email}';`);
  for (const p of PEOPLE) {
    sql(`
      insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
      values ('${org}', '${p.first} Passkey', '${p.email}', 'approved', 'member', now());
      insert into auth.users (
        id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
        created_at, updated_at, confirmation_token, recovery_token, email_change,
        email_change_token_new, email_change_token_current, email_change_confirm_status,
        phone_change, phone_change_token, raw_app_meta_data, raw_user_meta_data
      ) values (
        '${p.id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        '${p.email}', crypt('${PASSWORD}', gen_salt('bf', 10)), now(), now(), now(), '', '', '',
        '', '', 0, '', '',
        '{"provider": "email", "providers": ["email"], "org_id": "${org}"}',
        '{"first_name": "${p.first}", "last_name": "Passkey"}'
      );
      update public.profiles
         set role = 'member', approved_at = now(), setup_completed = true, first_name = '${p.first}', last_name = 'Passkey'
       where id = '${p.id}';
      insert into public.group_members (org_id, group_id, profile_id) values ('${org}', '${GROUP_B}', '${p.id}');`);
  }
});
test.afterAll(() => {
  sql(DROP_SQL);
});

/** A signed-out browser with its own password app, on the sign-in page. */
async function newBrowser(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const devtools = await context.newCDPSession(page);
  await devtools.send("WebAuthn.enable");
  await devtools.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const answered = page.waitForResponse((r) => r.url().endsWith("/auth/v1/settings"));
  await page.goto("/login");
  const settings = (await (await answered).json()) as { passkeys_enabled?: boolean };
  // CI's stack is started from supabase/config.toml, which has them on.
  if (process.env.CI) expect(settings.passkeys_enabled).toBe(true);
  test.skip(!settings.passkeys_enabled, "This stack was started before passkeys were on in supabase/config.toml.");
  return { page, close: () => context.close() };
}

async function signInWithPassword(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await button(page, "Sign in").click();
}

const heading = (page: Page, name: string) => page.getByRole("heading", { name });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** The person's own page, which only their session opens. */
async function expectSignedIn(page: Page) {
  await page.waitForURL((url) => !["/login", "/add-passkey"].includes(url.pathname));
  await expect(page.getByRole("button", { name: /^Account menu\. Signed in as Perry/ })).toBeVisible();
}

test("a passkey added from the offer signs the person in, until they delete it", async ({ browser, baseURL }) => {
  const { page, close } = await newBrowser(browser, baseURL!);
  try {
    await signInWithPassword(page, PERRY.email);
    await expect(heading(page, OFFER)).toBeVisible();
    await button(page, "Add a passkey").click();
    await expectSignedIn(page);

    await page.context().clearCookies();
    await page.goto("/login");
    await button(page, "Sign in with a passkey").click();
    await expectSignedIn(page);

    await page.goto("/settings/passkeys");
    const listed = page.getByRole("list", { name: "Your passkeys" }).getByRole("listitem");
    await expect(listed).toHaveCount(1);
    await expect(listed).toContainText("Last used");
    await listed.getByRole("button", { name: /^Delete / }).click();
    await button(page, "Delete passkey").click();
    await expect(page.getByText("You have no passkeys.")).toBeVisible();

    await page.context().clearCookies();
    await page.goto("/login");
    await button(page, "Sign in with a passkey").click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      "That passkey no longer signs you in. Sign in with your email and password.",
    );
    expect(new URL(page.url()).pathname).toBe("/login");
  } finally {
    await close();
  }
});

test("the offer is made once, in the first browser that shows it", async ({ browser, baseURL }) => {
  const first = await newBrowser(browser, baseURL!);
  try {
    await signInWithPassword(first.page, NOOR.email);
    await expect(heading(first.page, OFFER)).toBeVisible();
    await button(first.page, "Not now").click();
    await first.page.waitForURL("**/dashboard");
  } finally {
    await first.close();
  }

  const second = await newBrowser(browser, baseURL!);
  try {
    const seen: string[] = [];
    second.page.on("framenavigated", (frame) => seen.push(new URL(frame.url()).pathname));
    await signInWithPassword(second.page, NOOR.email);
    await second.page.waitForURL("**/dashboard");
    expect(seen).not.toContain("/add-passkey");
  } finally {
    await second.close();
  }
});
