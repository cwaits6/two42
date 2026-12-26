import { execFileSync } from "node:child_process";
import type { Locator, Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// A weekly Group B event Leo made; Zoe leads the group. The leader builds the
// list through the page, Chloe signs her household up, and Isaac, who hosts
// nothing, is given a job. "Let the group see who's coming" goes off part way
// through, and Isaac is pending for the last test.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const EVENT = "e5480000-0000-0000-0000-000000000001";
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
const { oneGroup: isaac, twoGroups: leo, householdPrimary: henry } = PERSONAS;
const HOUSEHOLD = "Mockingham";

const ISAAC_ROLE = (role: "pending" | "member") =>
  `update public.profiles set role = '${role}' where email = '${isaac.email}';`;
const CLEAR_SQL = `delete from public.events where id = '${EVENT}' or series_id = '${EVENT}'; ${ISAAC_ROLE("member")}`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by,
                             recurrence_frequency, recurrence_end_mode)
    select '${EVENT}', e.org_id, e.group_id, e.calendar_id, 'Chili night', now() + interval '3 days',
           now() + interval '3 days 1 hour', p.id, 'weekly', 'never'
    from public.events e join public.profiles p on p.email = '${leo.email}' and p.org_id = e.org_id
    where e.id = '${SUNDAY_CLASS}';
`;

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-Atq", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

test.beforeAll(() => {
  sql(SETUP_SQL);
});
test.afterAll(() => {
  sql(CLEAR_SQL);
});

const url = `/g/${GROUP_B}/calendar/${EVENT}`;
const dateUrl = (weeks: number) =>
  `${url}?occurrence=${encodeURIComponent(
    sql(`select to_char((start_time + interval '${weeks * 7} days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from public.events where id = '${EVENT}'`),
  )}`;
const list = (page: Page) => page.getByRole("region", { name: "What's needed" });
const item = (page: Page, name: string) => list(page).getByRole("listitem", { name, exact: true });
const signUp = (page: Page, itemName: string, who: string) =>
  item(page, itemName).getByRole("listitem", { name: who, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");

/** Presses a button of the open form and waits for the form to close, since the page behind it is hidden until then. */
async function finish(page: Page, name: string) {
  await dialog(page).getByRole("button", { name, exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
}

async function addItem(page: Page, name: string, needed: number, everyDate = false) {
  await list(page).getByRole("button", { name: "Add item" }).click();
  await dialog(page).getByLabel("Item or job").fill(name);
  await dialog(page).getByLabel("Number needed").fill(String(needed));
  const addTo = dialog(page).getByRole("radiogroup", { name: "Add to" });
  await expect(addTo.getByRole("radio", { name: "This date only" })).toBeChecked();
  if (everyDate) await addTo.getByRole("radio", { name: "Every date" }).click();
  await finish(page, "Save");
  await expect(item(page, name)).toBeVisible();
}

async function assign(page: Page, itemName: string, search: string, who: string) {
  await item(page, itemName).getByRole("button", { name: "Assign someone" }).click();
  await dialog(page).getByRole("searchbox", { name: "Search members" }).fill("zzzz");
  await expect(dialog(page).getByText("No members found.")).toBeVisible();
  await dialog(page).getByRole("searchbox", { name: "Search members" }).fill(search);
  await dialog(page).getByRole("button", { name: who }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(signUp(page, itemName, who)).toBeVisible();
}

async function expectNoHostButtons(scope: Locator) {
  for (const name of ["Add item", "Assign someone", "Edit", "Delete item", "Remove"]) {
    await expect(scope.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
}

test.describe("the group's leader, at 1280", () => {
  test.use({ persona: "leadsB", viewport: WIDE });

  test("adds items for one date and for every date, changes one, assigns a job and deletes from one date", async ({ page }) => {
    await page.goto(dateUrl(0));
    await expect(list(page).getByText("Nothing on the list yet. Add what people should bring or do.")).toBeVisible();

    await addItem(page, "Main dish", 2);
    await addItem(page, "Cleanup", 1);
    await addItem(page, "Coffee", 1, true);
    await expect(list(page).getByText("3 still open")).toBeVisible();

    await item(page, "Main dish").getByRole("button", { name: "Edit", exact: true }).click();
    await dialog(page).getByLabel("Number needed").fill("3");
    await finish(page, "Save");
    await expect(item(page, "Main dish")).toContainText("0 of 3");

    await assign(page, "Cleanup", "isaac", isaac.name);
    await expect(item(page, "Cleanup")).toContainText("Full");
    await expect(list(page).getByText("2 still open")).toBeVisible();

    await item(page, "Coffee").getByRole("button", { name: "Delete item" }).click();
    await expect(dialog(page).getByRole("heading", { name: "Delete which dates?" })).toBeVisible();
    await finish(page, "This date only");
    await expect(item(page, "Coffee")).toHaveCount(0);

    await page.goto(dateUrl(1));
    await expect(item(page, "Coffee")).toContainText("0 of 1");
    await expect(item(page, "Main dish")).toHaveCount(0);
    await expect(item(page, "Cleanup")).toHaveCount(0);
  });
});

test.describe("a member in a household, at 390", () => {
  test.use({ persona: "spouse", viewport: PHONE });

  test("signs her household up with a note, and has no host's buttons", async ({ page }) => {
    await page.goto(dateUrl(0));
    await expectNoHostButtons(list(page));
    await item(page, "Main dish").getByRole("button", { name: "Sign up" }).click();
    const who = dialog(page).getByRole("radiogroup", { name: "Who is signing up?" });
    await expect(who.getByRole("radio", { name: HOUSEHOLD, exact: true })).toBeChecked();
    await expect(who.getByRole("radio", { name: "Just me" })).not.toBeChecked();
    await dialog(page).getByLabel("Note (optional)").fill("Chili");
    await finish(page, "Sign up");
    await expect(signUp(page, "Main dish", HOUSEHOLD)).toContainText("Chili");
    await expect(item(page, "Main dish")).toContainText("1 of 3");
    await expect(signUp(page, "Main dish", HOUSEHOLD).getByRole("button", { name: "Take us off" })).toBeVisible();

    await page.goto(dateUrl(1));
    await expect(list(page)).not.toContainText(HOUSEHOLD);
  });
});

for (const [at, viewport] of [["390", PHONE], ["1280", WIDE]] as const) {
  test.describe(`a member who hosts nothing, with names showing, at ${at}`, () => {
    test.use({ persona: "oneGroup", viewport });

    test("reads every name and note, signs up, changes the note and gives the item back", async ({ page }) => {
      await page.goto(dateUrl(0));
      await expectNoHostButtons(list(page));
      await expect(signUp(page, "Main dish", HOUSEHOLD)).toContainText("Chili");
      await expect(signUp(page, "Main dish", HOUSEHOLD).getByRole("button")).toHaveCount(0);
      await expect(signUp(page, "Cleanup", isaac.name).getByRole("button", { name: "Take my name off" })).toBeVisible();
      await expect(item(page, "Cleanup").getByRole("button", { name: "Sign up" })).toHaveCount(0);

      await item(page, "Main dish").getByRole("button", { name: "Sign up" }).click();
      await dialog(page).getByRole("radio", { name: "Just me" }).click();
      await dialog(page).getByLabel("Note (optional)").fill("Rolls");
      await finish(page, "Sign up");
      await expect(signUp(page, "Main dish", isaac.name)).toContainText("Rolls");
      await expect(item(page, "Main dish")).toContainText("2 of 3");

      await signUp(page, "Main dish", isaac.name).getByRole("button", { name: "Edit note" }).click();
      await dialog(page).getByLabel("Note (optional)").fill("Cornbread");
      await finish(page, "Save");
      await expect(signUp(page, "Main dish", isaac.name)).toContainText("Cornbread");

      await signUp(page, "Main dish", isaac.name).getByRole("button", { name: "Take my name off" }).click();
      await expect(signUp(page, "Main dish", isaac.name)).toHaveCount(0);
      await expect(item(page, "Main dish")).toContainText("1 of 3");
    });
  });
}

test.describe("with the group not shown who's coming", () => {
  test.beforeAll(() => {
    sql(`update public.events set show_attendee_list = false where id = '${EVENT}'`);
  });

  for (const [at, viewport] of [["390", PHONE], ["1280", WIDE]] as const) {
    test.describe(`at ${at}`, () => {
      test.use({ viewport });

      test("a member sees how many, their own job, and no other name or note", async ({ browser, baseURL }) => {
        const { context, page } = await openAs(browser, baseURL!, "oneGroup");
        await page.setViewportSize(viewport);
        await page.goto(dateUrl(0));
        await expect(item(page, "Main dish")).toContainText("1 of 3");
        await expect(item(page, "Main dish").getByRole("listitem")).toHaveCount(0);
        await expect(list(page)).not.toContainText(HOUSEHOLD);
        await expect(list(page)).not.toContainText("Chili");
        await expect(signUp(page, "Cleanup", isaac.name)).toBeVisible();
        await context.close();
      });

      test("the leader still reads every name and note", async ({ browser, baseURL }) => {
        const { context, page } = await openAs(browser, baseURL!, "leadsB");
        await page.setViewportSize(viewport);
        await page.goto(dateUrl(0));
        await expect(signUp(page, "Main dish", HOUSEHOLD)).toContainText("Chili");
        await expect(signUp(page, "Cleanup", isaac.name)).toBeVisible();
        await context.close();
      });
    });
  }

  test.describe("the other person of the household", () => {
    test.use({ persona: "householdPrimary", viewport: PHONE });

    test("sees the sign-up his spouse made and changes its note", async ({ page }) => {
      await page.goto(dateUrl(0));
      await expect(signUp(page, "Main dish", HOUSEHOLD)).toContainText("Chili");
      await expect(signUp(page, "Cleanup", isaac.name)).toHaveCount(0);
      await signUp(page, "Main dish", HOUSEHOLD).getByRole("button", { name: "Edit note" }).click();
      await dialog(page).getByLabel("Note (optional)").fill("Mild chili");
      await finish(page, "Save");
      await expect(signUp(page, "Main dish", HOUSEHOLD)).toContainText("Mild chili");

      // His household is on it, so he is asked nothing and signs up as himself.
      await item(page, "Main dish").getByRole("button", { name: "Sign up" }).click();
      await expect(dialog(page).getByRole("radiogroup")).toHaveCount(0);
      await finish(page, "Sign up");
      await expect(signUp(page, "Main dish", henry.name)).toBeVisible();
      await expect(item(page, "Main dish").getByRole("button", { name: "Sign up" })).toHaveCount(0);
      await signUp(page, "Main dish", henry.name).getByRole("button", { name: "Take my name off" }).click();
      await expect(signUp(page, "Main dish", henry.name)).toHaveCount(0);
    });
  });
});

test.describe("the group's leader, at 390", () => {
  test.use({ persona: "leadsB", viewport: PHONE });

  test("adds, changes and assigns an item, is refused a number below its sign-ups, and deletes it", async ({ page }) => {
    await page.goto(dateUrl(0));
    await addItem(page, "Napkins", 2);
    await assign(page, "Napkins", "henry", henry.name);
    await assign(page, "Napkins", "isaac", isaac.name);

    await item(page, "Napkins").getByRole("button", { name: "Edit", exact: true }).click();
    await dialog(page).getByLabel("Number needed").fill("1");
    await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog(page).getByRole("alert")).toHaveText("2 already signed up. Remove one first.");
    await finish(page, "Cancel");

    await signUp(page, "Napkins", isaac.name).getByRole("button", { name: "Remove" }).click();
    await expect(signUp(page, "Napkins", isaac.name)).toHaveCount(0);
    await expect(item(page, "Napkins")).toContainText("1 of 2");

    await item(page, "Napkins").getByRole("button", { name: "Delete item" }).click();
    await expect(dialog(page).getByText("It has 1 sign-up. Nobody will be told.")).toBeVisible();
    await finish(page, "Delete item");
    await expect(item(page, "Napkins")).toHaveCount(0);

    await addItem(page, "Ice", 1);
  });
});

test.describe("two members after the last one", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("the second is told it just filled up", async ({ page, browser, baseURL }) => {
    const other = await openAs(browser, baseURL!, "admin");
    await page.goto(dateUrl(0));
    await other.page.goto(dateUrl(0));
    await item(page, "Ice").getByRole("button", { name: "Sign up" }).click();
    await item(other.page, "Ice").getByRole("button", { name: "Sign up" }).click();
    await expect(dialog(other.page).getByRole("button", { name: "Sign up", exact: true })).toBeVisible();

    await finish(page, "Sign up");
    await expect(item(page, "Ice")).toContainText("Full");

    await dialog(other.page).getByRole("button", { name: "Sign up", exact: true }).click();
    await expect(other.page.getByRole("alert").filter({ hasText: "That one just filled up." })).toBeVisible();
    expect(sql(`select count(*) from public.event_item_signups s join public.event_items i on i.id = s.item_id
                where i.event_id = '${EVENT}' and i.name = 'Ice'`)).toBe("1");
    await other.context.close();
  });
});

test.describe("a member moved back to pending", () => {
  test.use({ persona: "oneGroup", viewport: WIDE });

  test("has no list to read", async ({ page }) => {
    await page.goto(dateUrl(0));
    await expect(list(page)).toBeVisible();
    sql(ISAAC_ROLE("pending"));
    const response = await page.goto(dateUrl(0));
    expect(response?.status()).toBe(404);
    await expect(list(page)).toHaveCount(0);
    await expect(page.getByText("Cleanup")).toHaveCount(0);
    sql(ISAAC_ROLE("member"));
  });
});
