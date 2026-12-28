import { execFileSync } from "node:child_process";
import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PASSWORD, PERSONAS } from "./fixtures/personas";

// Paula Joinwell, Primary of the Joinwell Family household, and three people of
// her last name who haven't finished profile setup. The hooks create them
// through the stack's own Postgres container and remove them, their household
// and the one Olive adds.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const HOUSEHOLD = "0e2e0000-0000-4000-8000-000000000700";
const LAST = "Joinwell";
const person = (n: number, first: string) => ({
  id: `0e2e0000-0000-4000-8000-00000000070${n}`,
  first,
  name: `${first} ${LAST}`,
  email: `${first.toLowerCase()}.joinwell.e2e@example.test`,
});
const PAULA = person(1, "Paula");
const NICO = person(2, "Nico");
const SUNNY = person(3, "Sunny");
const OLIVE = person(4, "Olive");
const PEOPLE = [PAULA, NICO, SUNNY, OLIVE];
const ids = PEOPLE.map((p) => `'${p.id}'`).join(",");
const emails = PEOPLE.map((p) => `'${p.email}'`).join(",");
const FIVE = ["Child", "Spouse", "Parent", "Sibling", "Other"];
const READ_ONLY = "Only the primary or spouse of your household can change these details.";
const QUESTION = "Remove the people you added?";
const WIDTHS = [390, 1280];

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-At", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

const DROP_SQL = `
  delete from public.family_units
   where id = '${HOUSEHOLD}' or id in (select family_id from public.profiles where id in (${ids}));
  delete from auth.users where id in (${ids});
  delete from public.access_requests where email in (${emails});`;

test.beforeAll(() => {
  sql(DROP_SQL);
  const org = sql(`select org_id from public.profiles where email = '${PERSONAS.admin.email}';`);
  sql(`insert into public.family_units (id, org_id, family_name) values ('${HOUSEHOLD}', '${org}', '${LAST} Family');`);
  for (const p of PEOPLE) {
    sql(`
      insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
      values ('${org}', '${p.name}', '${p.email}', 'approved', 'member', now());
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
        '{"first_name": "${p.first}", "last_name": "${LAST}"}'
      );
      update public.profiles
         set role = 'member', approved_at = now(), setup_completed = ${p === PAULA},
             first_name = '${p.first}', last_name = '${LAST}',
             family_id = ${p === PAULA ? `'${HOUSEHOLD}'` : "null"}
       where id = '${p.id}';
      insert into public.group_members (org_id, group_id, profile_id)
      values ('${org}', '${GROUP_B}', '${p.id}');`);
  }
});
test.afterAll(() => {
  sql(DROP_SQL);
});

async function signIn(browser: Browser, baseURL: string, email: string) {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign In" }).click();
  await page.waitForURL((url) => url.pathname !== "/login");
  return { context, page };
}

const relationship = (page: Page) => page.getByRole("combobox", { name: "Relationship", exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function choose(page: Page, name: "Household" | "Relationship", option: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
/** The relationships offered, closing the list again. */
async function offered(page: Page) {
  await relationship(page).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  const labels = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
  return labels;
}

/** Walks setup to the Household step and joins the Joinwell Family household. */
async function join(page: Page) {
  await page.goto("/profile/setup");
  await button(page, "Continue").click();
  await button(page, "Skip").click();
  await button(page, "Continue").click();
  await button(page, "Find my household").click();
  await joinPaulas(page);
}
const joinPaulas = (page: Page) => page.getByRole("button", { name: /^Join/ }).first().click();

async function finish(page: Page) {
  await button(page, "Continue").click();
  await button(page, "Finish setup").click();
  await page.waitForURL("**/dashboard");
}

function card(page: Page, heading: string) {
  return page.locator('[data-slot="card"]', { has: page.getByRole("heading", { name: heading }) });
}
/** A person's row under Members with an account. */
const row = (page: Page, name: string) =>
  card(page, "Members with an account").locator("div", { has: page.getByText(name, { exact: true }) }).last();
async function openHousehold(page: Page) {
  await page.goto("/profile?tab=household");
  await expect(card(page, "Members with an account")).toBeVisible();
}
const primaries = () =>
  sql(`select count(*) from public.profiles where family_id = '${HOUSEHOLD}' and relationship = 'primary';`);

test("someone joining a household must say how they are related, and can go back to the list", async ({ browser, baseURL }) => {
  const { context, page } = await signIn(browser, baseURL!, NICO.email);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await join(page);
    await expect(relationship(page)).toContainText("Choose a relationship");
    await expect(page.getByText("People in your household")).toHaveCount(0);
    await button(page, "Continue").click();
    await expect(page.getByText("Choose your relationship.")).toBeVisible();
    await expect(relationship(page)).toBeFocused();
    expect(await offered(page)).toEqual(FIVE);

    await choose(page, "Relationship", "Parent");
    await button(page, "Choose a different household").click();
    await expect(button(page, "I have my own household")).toBeVisible();
    await joinPaulas(page);
    await expect(relationship(page)).toContainText("Choose a relationship");
  }
  expect(sql(`select coalesce(family_id::text, 'none') from public.profiles where id = '${NICO.id}';`)).toBe("none");
  await context.close();
});

test("someone who joins as Child is listed as Child and only reads the household's details", async ({ browser, baseURL }) => {
  const { context, page } = await signIn(browser, baseURL!, NICO.email);
  await join(page);
  await choose(page, "Relationship", "Child");
  await expect(page.getByText("People in your household")).toHaveCount(0);
  await finish(page);
  await openHousehold(page);
  await expect(row(page, NICO.name)).toContainText("Child");
  await expect(row(page, PAULA.name)).toContainText("Primary");
  await expect(page.getByText(READ_ONLY)).toBeVisible();
  expect(primaries()).toBe("1");
  await context.close();
});

test("a spouse can list people, and is asked before a change clears them", async ({ browser, baseURL }) => {
  const { context, page } = await signIn(browser, baseURL!, SUNNY.email);
  const addPip = async () => {
    await choose(page, "Relationship", "Spouse");
    await button(page, "Add child").click();
    await page.locator("#add_first_name").fill("Pip");
    await button(page, "Add child").click();
    await expect(button(page, "Remove Pip")).toBeVisible();
  };
  const question = page.getByRole("alertdialog", { name: QUESTION }).or(page.getByRole("dialog", { name: QUESTION }));
  await join(page);
  await addPip();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await choose(page, "Relationship", "Child");
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(relationship(page)).toContainText("Spouse");
    await button(page, "Choose a different household").click();
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(button(page, "Remove Pip")).toBeVisible();
  }
  await choose(page, "Relationship", "Child");
  await question.getByRole("button", { name: "Remove them" }).click();
  await expect(relationship(page)).toContainText("Child");
  await expect(page.getByText("People in your household")).toHaveCount(0);
  await choose(page, "Relationship", "Spouse");
  await expect(button(page, "Remove Pip")).toHaveCount(0);

  await addPip();
  await finish(page);
  await openHousehold(page);
  await expect(row(page, SUNNY.name)).toContainText("Spouse");
  await expect(page.getByText(READ_ONLY)).toHaveCount(0);
  await expect(card(page, "Others in your household").getByText("Pip", { exact: true })).toHaveCount(1);
  expect(primaries()).toBe("1");
  await context.close();
});

test("someone with a home of their own gets a new household of the same name, as its Primary", async ({ browser, baseURL }) => {
  const { context, page } = await signIn(browser, baseURL!, OLIVE.email);
  await join(page);
  await button(page, "Choose a different household").click();
  await button(page, "I have my own household").click();
  await expect(page.getByText("Household added.")).toBeVisible();
  await expect(relationship(page)).toHaveCount(0);
  await finish(page);
  await openHousehold(page);
  await expect(row(page, OLIVE.name)).toContainText("Primary");
  await expect(card(page, "Members with an account").getByText(PAULA.name)).toHaveCount(0);
  const [family, name] = sql(`
    select f.id, f.family_name from public.family_units f join public.profiles p on p.family_id = f.id
     where p.id = '${OLIVE.id}';`).split("|");
  expect(family).not.toBe(HOUSEHOLD);
  expect(name).toBe(`${LAST} Family`);
  await context.close();
});

test.describe("the church admin", () => {
  test.use({ persona: "admin" });

  for (const width of WIDTHS) {
    test(`at ${width}, can't invite someone into a household without a relationship`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/admin/members/invite");
      await expect(relationship(page)).toHaveCount(0);
      await page.getByLabel("Email").fill("sky.newcomb.e2e@example.test");
      await page.getByLabel("First name").fill("Sky");
      await page.getByLabel("Last name").fill("Newcomb");
      await choose(page, "Household", "Mockingham");
      expect(await offered(page)).toEqual(FIVE);
      await button(page, "Send invite").click();
      await expect(page.getByText("Choose their relationship.")).toBeVisible();
      await expect(relationship(page)).toBeFocused();
      await choose(page, "Household", "No household");
      await expect(relationship(page)).toHaveCount(0);
    });

    test(`at ${width}, changes the relationship of someone with an account, and with it who can change the household`, async ({
      browser,
      baseURL,
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const save = async (p: typeof NICO, from: string, to: string) => {
        await page.goto(`/admin/members/${p.id}`);
        await expect(relationship(page)).toContainText(from);
        await choose(page, "Relationship", to);
        await button(page, "Save changes").click();
        await expect(page.getByText("Profile saved.")).toBeVisible();
      };
      const readOnly = async (p: typeof NICO, count: number) => {
        const { context, page: theirs } = await signIn(browser, baseURL!, p.email);
        await openHousehold(theirs);
        await expect(theirs.getByText(READ_ONLY)).toHaveCount(count);
        await context.close();
      };

      await page.goto(`/admin/members/${NICO.id}`);
      expect(await offered(page)).toEqual(FIVE);
      await choose(page, "Household", "Mockingham");
      await expect(relationship(page)).toContainText("Choose a relationship");
      await button(page, "Save changes").click();
      await expect(page.getByText("Choose their relationship.")).toBeVisible();

      await save(PAULA, "Primary", "Child");
      await readOnly(PAULA, 1);
      // Nobody is Primary now, so Nico can be.
      await page.goto(`/admin/members/${NICO.id}`);
      expect(await offered(page)).toEqual(["Primary", ...FIVE]);
      await save(NICO, "Child", "Primary");
      await readOnly(NICO, 0);

      await save(NICO, "Primary", "Child");
      await save(PAULA, "Child", "Primary");
      expect(primaries()).toBe("1");
    });
  }
});
