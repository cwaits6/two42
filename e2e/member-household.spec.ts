import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// The seed has nobody without an account in a household, so the hooks add two
// members without an account to Group B: Elijah Mockingham, who goes by Eli and
// whom the Mockingham household also lists without an account, and Nia Newell,
// in a household that lists her too, whom the church admin's account, which has
// no household, is asked to link to. They are removed afterwards, and the
// admin's account and Chloe's relationship are put back.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const ELI_ID = "b0000000-0000-0000-0000-0000000000f5";
const NIA_ID = "b0000000-0000-0000-0000-0000000000f6";
const ELI = "Eli Mockingham";
const MOCKINGHAM = "f0000000-0000-0000-0000-000000000005";
const NEWELL = "f0000000-0000-0000-0000-0000000e2e06";
const ELI_LISTING = "d0000000-0000-0000-0000-0000000e2e06";
const NIA_LISTING = "d0000000-0000-0000-0000-0000000e2e07";
const CHLOE = "a0000000-0000-0000-0000-000000000112";
const TOKEN = "e2".repeat(32);
const { admin, leadsB } = PERSONAS;

const ORG = `(select org_id from public.groups where id = '${GROUP_B}')`;
const EDIT_ELI = `/admin/members/${ELI_ID}`;
const LISTED_ONCE = "Profile saved. Elijah is listed once in the household.";

const DROP_SQL = `
  delete from public.family_members where id in ('${ELI_LISTING}', '${NIA_LISTING}');
  delete from public.member_without_account_adds where id in ('${ELI_ID}', '${NIA_ID}');
  delete from auth.users where id in ('${ELI_ID}', '${NIA_ID}');
  update public.profiles set family_id = null, relationship = 'primary' where email = '${admin.email}';
  update public.profiles set relationship = 'spouse' where id = '${CHLOE}';
  delete from public.family_units where id = '${NEWELL}';
`;

const add = (id: string, first: string, last: string) => `
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    select '${id}', g.org_id, g.id, '${first}', '${last}', p.id
    from public.groups g join public.profiles p on p.org_id = g.org_id and p.email = '${leadsB.email}'
    where g.id = '${GROUP_B}';
  insert into auth.users (id, email) values ('${id}', 'no-login-${id}@no-login.invalid');
`;

const SETUP_SQL = `
  ${DROP_SQL}
  ${add(ELI_ID, "Elijah", "Mockingham")}
  ${add(NIA_ID, "Nia", "Newell")}
  update public.profiles set preferred_name = 'Eli', birth_month = 5, birth_day = 3 where id = '${ELI_ID}';
  insert into public.family_members (id, org_id, family_id, first_name, last_name, relationship, birth_month, birth_day)
    values ('${ELI_LISTING}', ${ORG}, '${MOCKINGHAM}', 'Eli', 'Mockingham', 'child', 5, 3);
  insert into public.family_units (id, org_id, family_name) values ('${NEWELL}', ${ORG}, 'The Newell Family');
  update public.profiles set family_id = '${NEWELL}', relationship = 'sibling' where id = '${NIA_ID}';
  insert into public.family_members (id, org_id, family_id, first_name, last_name, relationship, claimed_profile_id)
    values ('${NIA_LISTING}', ${ORG}, '${NEWELL}', 'Nia', 'Newell', 'sibling', '${NIA_ID}');
  insert into public.member_account_requests (org_id, kind, member_id, group_id, account_id, token_hash, expires_at, armed_at, created_by)
    select g.org_id, 'link', '${NIA_ID}', g.id, a.id, '${createHash("sha256").update(TOKEN).digest("hex")}', now() + interval '7 days', now(), l.id
    from public.groups g
    join public.profiles a on a.org_id = g.org_id and a.email = '${admin.email}'
    join public.profiles l on l.org_id = g.org_id and l.email = '${leadsB.email}'
    where g.id = '${GROUP_B}';
`;

function runSql(sql: string) {
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-c", sql],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

test.beforeAll(() => runSql(SETUP_SQL));
test.afterAll(() => runSql(DROP_SQL));

const field = (page: Page, name: "Household" | "Relationship") => page.getByRole("combobox", { name });

async function choose(page: Page, name: "Household" | "Relationship", option: string) {
  await field(page, name).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(field(page, name)).toContainText(option);
}

const save = (page: Page) => page.getByRole("button", { name: "Save changes" }).click();

/** Reads Edit member again from the database. */
async function expectSaved(page: Page, household: string, relationship: string | null) {
  await page.goto(EDIT_ELI);
  await expect(field(page, "Household")).toContainText(household);
  if (relationship) await expect(field(page, "Relationship")).toContainText(relationship);
  else await expect(field(page, "Relationship")).toHaveCount(0);
}

const othersCard = (page: Page) =>
  page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Others in your household" }) });
const accountsCard = (page: Page) =>
  page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Members with an account" }) });

async function openHousehold(page: Page) {
  await page.goto("/profile?tab=household");
  await expect(page.getByRole("heading", { name: "Others in your household" })).toBeVisible();
}

test.describe("the church admin", () => {
  test.use({ persona: "admin" });

  for (const width of [390, 1280]) {
    test(`at ${width}, puts a member without an account in a household and takes them out`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(EDIT_ELI);
      await expect(page.getByText("so they have no church role here.")).toBeVisible();
      await expect(field(page, "Relationship")).toHaveCount(0);
      await choose(page, "Household", "Placeholder");
      await expect(field(page, "Relationship")).toContainText("Choose a relationship");
      await save(page);
      await expect(page.getByText("Choose their relationship.")).toBeVisible();
      await expectSaved(page, "No household", null);

      // The Placeholder household lists nobody, so nothing is asked.
      await choose(page, "Household", "Placeholder");
      await choose(page, "Relationship", "Sibling");
      await save(page);
      await expect(page.getByText("Profile saved.")).toBeVisible();
      await expectSaved(page, "Placeholder", "Sibling");

      await choose(page, "Household", "No household");
      await save(page);
      await expect(page.getByText("Profile saved.")).toBeVisible();
      await expectSaved(page, "No household", null);
    });
  }

  test("is asked if they are someone the household lists, and saves nothing on Cancel", async ({ page }) => {
    await page.goto(EDIT_ELI);
    await choose(page, "Household", "Mockingham");
    await choose(page, "Relationship", "Child");
    await save(page);
    const question = page.getByRole("dialog", { name: "Is this the same Eli?" });
    await expect(question).toContainText("Eli Mockingham is already listed in the household named Mockingham without an account.");
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(field(page, "Household")).toContainText("Mockingham");
    await expectSaved(page, "No household", null);
  });

  test("says they are the same person, and is not asked again", async ({ page }) => {
    await page.goto(EDIT_ELI);
    await choose(page, "Household", "Mockingham");
    await choose(page, "Relationship", "Child");
    await save(page);
    await page.getByRole("dialog", { name: "Is this the same Eli?" }).getByRole("button", { name: "Same person" }).click();
    await expect(page.getByText(LISTED_ONCE)).toBeVisible();
    await expectSaved(page, "Mockingham", "Child");
    await save(page);
    await expect(page.getByText("Profile saved.", { exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("sees them once on Households, as a member", async ({ page }) => {
    await page.goto("/admin/families");
    await expect(page.getByRole("row").filter({ hasText: "Henry Mockingham" })).toContainText(ELI);
    await page.getByRole("button", { name: "Edit Mockingham" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Jack Mockingham")).toBeVisible();
    await expect(dialog.getByText(ELI)).toHaveCount(0);
  });
});

test.describe("a member who shares a group with them", () => {
  test.use({ persona: "oneGroup" });

  test("sees them once in Birthdays and in the household's directory entry", async ({ page }) => {
    await page.goto("/directory/birthdays");
    await page.getByRole("switch", { name: "Also show household members" }).click();
    await expect(page.getByRole("link", { name: /Jack Mockingham/ })).toHaveCount(1);
    await expect(page.getByRole("link", { name: new RegExp(ELI) })).toHaveCount(1);

    await page.goto(`/directory/families?family=${MOCKINGHAM}`);
    await expect(page.getByRole("heading", { name: "Mockingham" })).toBeVisible();
    await expect(page.getByRole("main").getByText("Jack Mockingham")).toHaveCount(1);
    await expect(page.getByRole("main").getByText(ELI)).toHaveCount(1);
  });
});

test.describe("the household's primary", () => {
  test.use({ persona: "householdPrimary" });

  test("edits them, changes their relationship, and has no way to remove them", async ({ page }) => {
    await openHousehold(page);
    const others = othersCard(page);
    await expect(others.getByText(ELI)).toHaveCount(1);
    await expect(others.getByText("No account", { exact: true })).toHaveCount(1);
    await expect(others.getByText("Only a church admin can take a member marked No account out of the household.")).toBeVisible();
    await expect(accountsCard(page).getByText(ELI)).toHaveCount(0);
    await expect(others.getByRole("button", { name: "Remove Jack Mockingham" })).toBeVisible();
    await expect(others.getByRole("button", { name: `Remove ${ELI}` })).toHaveCount(0);

    await others.getByRole("button", { name: `Edit ${ELI}` }).click();
    await choose(page, "Relationship", "Sibling");
    await openHousehold(page);
    await expect(othersCard(page).getByText("Sibling")).toBeVisible();
  });
});

test.describe("someone else in the household", () => {
  test.use({ persona: "spouse" });

  test("gets neither Edit nor Remove, and is not told they edit their own profile", async ({ page }) => {
    runSql(`update public.profiles set relationship = 'sibling' where id = '${CHLOE}';`);
    await openHousehold(page);
    await expect(othersCard(page).getByText(ELI)).toHaveCount(1);
    await expect(page.getByRole("button", { name: `Edit ${ELI}` })).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Remove ${ELI}` })).toHaveCount(0);
    await expect(othersCard(page).getByText("They edit their own profile")).toHaveCount(0);
  });
});

test.describe("an account with no household asked to link", () => {
  test.use({ persona: "admin" });

  test("sees the relationship the primary chose on Edit member", async ({ page }) => {
    await expectSaved(page, "Mockingham", "Sibling");
  });

  test("is told which household they join, and is in it after linking", async ({ page }) => {
    await page.goto(`/link-account/${TOKEN}`);
    await expect(page.getByText("The Newell Family household", { exact: true })).toBeVisible();
    await expect(page.getByText("you're added to the household named The Newell Family.")).toBeVisible();
    await page.getByRole("button", { name: "Link to my account" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/link-account"));
    await openHousehold(page);
    await expect(page.getByText("The Newell Family").first()).toBeVisible();
    await expect(page.getByText("Nia Newell")).toHaveCount(0);
  });

  test("is not listed a second time on Households after linking", async ({ page }) => {
    await page.goto("/admin/families");
    await page.getByRole("button", { name: "Edit The Newell Family" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("No one is listed without an account yet.")).toBeVisible();
    await expect(dialog.getByText("Nia Newell")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Delete household" }).click();
    await expect(
      page.getByText("Its 1 member is left without a household. This can't be undone."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).last().click();
  });
});
