import { execFileSync } from "node:child_process";
import type { Browser, Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { PASSWORD, PERSONAS } from "./fixtures/personas";

// Three people who set up their accounts from setup links: Rowan, whom the
// Seedly household listed as Spouse and invited, and Robin and Casey, whom a
// church admin's invite listed as Other and as Child. The hooks write the listings, invites and
// links through the stack's own Postgres container, remove all three, and put
// back the unit and home phone the spec changes on the Seedly household; Isaac,
// its Primary, comes from the seed.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const ISAAC = PERSONAS.oneGroup;
const READ_ONLY = "Only the primary or spouse of your household can change these details.";

const ROWAN = {
  first: "Rowan",
  name: "Rowan Seedly",
  email: "rowan.seedly.e2e@example.test",
  relationship: "spouse",
  listing: "0e2e0000-0000-4000-8000-000000000621",
  invite: "0e2e0000-0000-4000-8000-000000000631",
  link: "e6061".repeat(12),
  adult: false,
};
const ROBIN = {
  first: "Robin",
  name: "Robin Seedly",
  email: "robin.invited.e2e@example.test",
  relationship: "other",
  listing: "0e2e0000-0000-4000-8000-000000000622",
  invite: "0e2e0000-0000-4000-8000-000000000632",
  link: "e6062".repeat(12),
  adult: true,
};
const CASEY = {
  first: "Casey",
  name: "Casey Seedly",
  email: "casey.invited.e2e@example.test",
  relationship: "child",
  listing: "0e2e0000-0000-4000-8000-000000000623",
  invite: "0e2e0000-0000-4000-8000-000000000633",
  link: "e6063".repeat(12),
  adult: true,
};
const PEOPLE = [ROWAN, ROBIN, CASEY];
const emails = PEOPLE.map((p) => `'${p.email}'`).join(",");
const listings = PEOPLE.map((p) => `'${p.listing}'`).join(",");
const ISAACS = `(select family_id from public.profiles where email = '${ISAAC.email}')`;

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-At", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

const DROP_SQL = `
  delete from auth.users where email in (${emails});
  delete from public.access_requests where email in (${emails});
  delete from public.family_members where id in (${listings});`;

let restoreDetails = "";

test.beforeAll(() => {
  sql(DROP_SQL);
  restoreDetails = sql(`
    select format('update public.family_units set address_line2 = %L, phone_home = %L where id = %L;', address_line2, phone_home, id)
    from public.family_units where id = ${ISAACS};`);
  for (const p of PEOPLE) {
    sql(`
      insert into public.family_members (id, org_id, family_id, first_name, last_name, relationship, listed_as_adult)
        select '${p.listing}', org_id, family_id, '${p.first}', 'Seedly', '${p.relationship}', ${p.adult}
        from public.profiles where email = '${ISAAC.email}';
      insert into public.family_invites (org_id, family_id, family_member_id, invite_email, token, created_by)
        select org_id, family_id, '${p.listing}', '${p.email}', '${p.invite}', id
        from public.profiles where email = '${ISAAC.email}';
      insert into public.access_requests
        (org_id, name, email, status, approved_role, reviewed_at, signup_token, token_expires_at, invite_token)
        select org_id, '${p.name}', '${p.email}', 'approved', 'member', now(), '${p.link}', now() + interval '1 day', '${p.invite}'
        from public.profiles where email = '${ISAAC.email}';`);
  }
});

test.afterAll(() => {
  sql(DROP_SQL + restoreDetails);
});

function card(page: Page, heading: string) {
  return page.locator('[data-slot="card"]', { has: page.getByRole("heading", { name: heading }) });
}

/** A person's row under Members with an account. */
const row = (page: Page, name: string) =>
  card(page, "Members with an account").locator("div", { has: page.getByText(name, { exact: true }) }).last();

/** Sets up the account from its link, then opens My profile, Household as them. */
async function setUp(browser: Browser, baseURL: string, person: typeof ROWAN) {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(`/setup-account?token=${person.link}`);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByLabel(/^Confirm/).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL((url) => url.pathname !== "/setup-account");
  // Profile setup has its own specs; it asks an invited person for no relationship.
  sql(`update public.profiles set setup_completed = true where email = '${person.email}';`);
  await page.goto("/profile?tab=household");
  await expect(card(page, "Members with an account")).toBeVisible();
  return { context, page };
}

test("someone the household listed as Spouse is its Spouse, and can change the household", async ({ browser, baseURL }) => {
  const { context, page } = await setUp(browser, baseURL!, ROWAN);
  await expect(row(page, ROWAN.name)).toContainText("Spouse");
  await expect(page.getByText(READ_ONLY)).toHaveCount(0);
  await page.locator("#address_line2").fill("Unit 606");
  // The seed's number is not one the form accepts.
  await page.getByLabel("Home phone").fill("");
  await page.getByRole("button", { name: "Save household" }).click();
  await expect(page.getByText("Household saved.")).toBeVisible();
  await context.close();
});

test("someone a church admin invited is Other, and only reads the household's details", async ({ browser, baseURL }) => {
  const { context, page } = await setUp(browser, baseURL!, ROBIN);
  await expect(row(page, ROBIN.name)).toContainText("Other");
  await expect(row(page, ROBIN.name)).not.toContainText("Primary");
  await expect(page.getByText(READ_ONLY)).toBeVisible();
  await expect(page.locator("#address_line2")).toHaveCount(0);
  await context.close();
});

test("an adult a church admin invited as Child keeps the invite while the household relabels them", async ({ browser, baseURL }) => {
  const isaac = await openAs(browser, baseURL!, "oneGroup");
  for (const relationship of ["Other", "Child"]) {
    await isaac.page.goto("/profile?tab=household");
    await isaac.page.getByRole("button", { name: `Edit ${CASEY.name}` }).click();
    const form = isaac.page.getByRole("dialog");
    await form.getByRole("combobox", { name: "Relationship" }).click();
    await isaac.page.getByRole("option", { name: relationship, exact: true }).click();
    await expect(form.getByRole("combobox", { name: "Grade" })).toHaveCount(0);
    await form.getByRole("button", { name: "Save changes" }).click();
    // Making a child of someone without an account would ask first.
    await expect(isaac.page.getByRole("dialog")).toHaveCount(0);
    await expect(card(isaac.page, "Others in your household").locator("div", { has: isaac.page.getByText(CASEY.name) }).last())
      .toContainText(relationship);
  }
  await isaac.context.close();

  const { context, page } = await setUp(browser, baseURL!, CASEY);
  await expect(row(page, CASEY.name)).toContainText("Child");
  await expect(page.getByText(READ_ONLY)).toBeVisible();
  await context.close();
});

test("the directory shows each person's relationship", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "admin");
  const household = sql(`select ${ISAACS};`);
  await page.goto(`/directory/families?family=${household}`);
  await expect(page.getByRole("heading", { name: "Seedly" })).toBeVisible();
  const person = (name: string) => page.getByRole("main").getByRole("button", { name });
  await expect(person(ROWAN.name)).toContainText("Spouse");
  await expect(person(ROBIN.name)).toContainText("Other");
  await context.close();
});

// The state the one-time correction leaves: stored as Child, with the listing
// still there. The correction itself is proven in pgTAP; run here it would
// change other people on a shared stack.
test("a person stored as Child reads Child and only reads the details, and the Primary can set them back", async ({ browser, baseURL }) => {
  sql(`update public.profiles set relationship = 'child' where email = '${ROBIN.email}';`);
  const signIn = async () => {
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email").fill(ROBIN.email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.locator("form").getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL((url) => url.pathname !== "/login");
    return { context, page };
  };
  const robin = await signIn();
  await robin.page.goto("/profile?tab=household");
  await expect(row(robin.page, ROBIN.name)).toContainText("Child");
  await expect(robin.page.getByText(READ_ONLY)).toBeVisible();

  const isaac = await openAs(browser, baseURL!, "oneGroup");
  await isaac.page.goto("/profile?tab=household");
  await expect(isaac.page.getByText(READ_ONLY)).toHaveCount(0);
  await isaac.page.getByRole("button", { name: `Edit ${ROBIN.name}` }).click();
  await isaac.page.getByRole("combobox", { name: "Relationship to household" }).click();
  await isaac.page.getByRole("option", { name: "Primary", exact: true }).click();
  await expect(isaac.page.getByText("Relationship saved.")).toBeVisible();
  await isaac.context.close();

  await robin.page.goto("/profile?tab=household");
  await expect(row(robin.page, ROBIN.name)).toContainText("Primary");
  await expect(robin.page.getByText(READ_ONLY)).toHaveCount(0);
  await robin.context.close();
});
