import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// Group B gets a weekly event Leo made, co-hosted by Isaac and the church
// admin, with answers on its first two dates. Hannah, Leo's spouse, and Ruth
// are hidden from the directory: Hannah answers the first date and Ruth only
// the second. Henry has not answered; his spouse Chloe is Going. Leo and
// Hannah bring an adult and a kid to the first date. The leader
// turns "Let the group see who's coming" off part way through.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const EVENT = "e5360000-0000-0000-0000-000000000001";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const SETTING = "Let the group see who's coming";
const WHOLE_EVENT_LINE = "Co-hosts and other event settings are set on the whole event.";
const { admin, oneGroup: isaac, twoGroups: leo, leadsB: zoe, spouse: chloe } = PERSONAS;
const CALEB = { email: "caleb.dummyfield@example.test", name: "Caleb Dummyfield Jr." };
const HANNAH = { email: "hannah.loremsworth@example.test", name: "Hannah Loremsworth" };
const RUTH = { email: "ruth.fixtureton@example.test", name: "Ruth Fixtureton" };
const HENRY = PERSONAS.householdPrimary.name;

const HIDE_SQL = (hidden: boolean) =>
  `update public.profiles set is_unlisted = ${hidden} where email in ('${HANNAH.email}', '${RUTH.email}');`;
const CLEAR_SQL = `delete from public.events where id = '${EVENT}' or series_id = '${EVENT}'; ${HIDE_SQL(false)}`;
const answers = [
  [CALEB, "yes", 0], [zoe, "yes", 0], [HANNAH, "yes", 0], [leo, "yes", 0], [chloe, "yes", 0],
  [admin, "maybe", 0], [isaac, "no", 0], [RUTH, "maybe", 7],
] as const;
const SETUP_SQL = `
  ${CLEAR_SQL}
  ${HIDE_SQL(true)}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by,
                             recurrence_frequency, recurrence_end_mode,
                             ask_head_counts, allow_others, others_limit, ask_childcare)
    select '${EVENT}', e.org_id, e.group_id, e.calendar_id, 'Harvest supper', now() + interval '3 days',
           now() + interval '3 days 1 hour', p.id, 'weekly', 'never', true, true, 3, true
    from public.events e join public.profiles p on p.email = '${leo.email}' and p.org_id = e.org_id
    where e.id = '${SUNDAY_CLASS}';
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select e.org_id, e.id, e.group_id, p.id
    from public.events e join public.profiles p on p.org_id = e.org_id
    where e.id = '${EVENT}' and p.email in ('${isaac.email}', '${admin.email}');
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select e.org_id, e.id, p.id, a.status, (e.start_time at time zone o.timezone)::date + a.days
    from (values ${answers.map(([who, status, days]) => `('${who.email}', '${status}', ${days})`).join(", ")}) as a (email, status, days)
    join public.profiles p on p.email = a.email
    join public.events e on e.id = '${EVENT}' and e.org_id = p.org_id
    join public.organizations o on o.id = e.org_id;
  insert into public.event_answer_counts (org_id, event_id, occurrence_date, family_id, others_adults, others_kids, childcare_kids)
    select e.org_id, e.id, (e.start_time at time zone o.timezone)::date, p.family_id, 1, 1, 1
    from public.events e join public.organizations o on o.id = e.org_id
    join public.profiles p on p.email = '${leo.email}' and p.org_id = e.org_id
    where e.id = '${EVENT}';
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

/** The page of the event's date `week` weeks after its first. */
const dateUrl = (week: number, path = "") => {
  const start = sql(
    `select to_char((start_time + interval '${week * 7} days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from public.events where id = '${EVENT}'`,
  );
  return `/g/${GROUP_B}/calendar/${EVENT}${path}?occurrence=${encodeURIComponent(start)}`;
};
const heading = (page: Page) => page.getByRole("heading", { name: "Who's coming" });
/** The heading's own card. */
const card = (page: Page) => heading(page).locator("xpath=../..");
const countLine = (page: Page) => heading(page).locator("xpath=following-sibling::span");
const headCount = (page: Page) => page.getByTestId("head-count");
const namesIn = (page: Page, list: string) =>
  page.getByRole("list", { name: list, exact: true }).locator("li > span:first-of-type").allTextContents();

async function expectHostLists(page: Page) {
  await page.goto(dateUrl(0));
  await expect(countLine(page)).toHaveText("5 going · 1 maybe · 1 can't go · 2 no reply yet");
  expect(await namesIn(page, "Going 5")).toEqual([CALEB.name, zoe.name, HANNAH.name, leo.name, chloe.name]);
  expect(await namesIn(page, "Maybe 1")).toEqual([admin.name]);
  expect(await namesIn(page, "Can't go 1")).toEqual([isaac.name]);
  expect(await namesIn(page, "No reply yet 2")).toEqual([RUTH.name, HENRY]);
  // The Dummyfields sit together. Hannah is hidden, so she is apart from Leo, who alone holds what the two bring.
  const entries = page.getByTestId("household-entry");
  await expect(entries).toHaveCount(2);
  expect(await entries.nth(0).locator("li > span:first-of-type").allTextContents()).toEqual([CALEB.name, zoe.name]);
  expect(await entries.nth(1).locator("li > span:first-of-type").allTextContents()).toEqual([leo.name]);
  await expect(card(page).getByText(/^Others coming:/)).toHaveCount(1);
  await expect(entries.nth(1).locator("p")).toHaveText("Others coming: 1 adult, 1 kid · Childcare: 1 kid");
  await expect(headCount(page)).toContainText("6 adults · 1 kid");
  await expect(headCount(page)).toContainText("1 kid needs childcare");
  await expect(card(page).getByRole("link")).toHaveCount(0);
  await expect(page.getByText(/not listed in the directory/)).toHaveCount(0);

  await page.goto(dateUrl(1));
  await expect(countLine(page)).toHaveText("1 maybe · 8 no reply yet");
  expect(await namesIn(page, "Maybe 1")).toEqual([RUTH.name]);
  const waiting = await namesIn(page, "No reply yet 8");
  expect(waiting).toHaveLength(8);
  expect(waiting).toContain(HANNAH.name);
}

/** A member gets the date's adults and kids, and no household's own numbers. */
async function expectTotalsOnly(page: Page) {
  await expect(headCount(page)).toContainText("6 adults · 1 kid");
  await expect(headCount(page)).not.toContainText("childcare");
  await expect(card(page).getByText(/^Others coming:/)).toHaveCount(0);
}

async function expectMemberNames(page: Page) {
  await page.goto(dateUrl(0));
  await expect(countLine(page)).toHaveText("5 going · 1 maybe");
  expect(await card(page).locator("li > span:first-of-type").allTextContents()).toEqual([
    CALEB.name, zoe.name, HANNAH.name, leo.name, chloe.name, admin.name,
  ]);
  await expect(page.getByRole("heading", { name: /^(Can't go|No reply yet)/ })).toHaveCount(0);
  await expectTotalsOnly(page);
  await expect(card(page).getByRole("link")).toHaveCount(0);
  await page.goto(dateUrl(1));
  await expect(countLine(page)).toHaveText("1 maybe");
  expect(await card(page).locator("li > span:first-of-type").allTextContents()).toEqual([RUTH.name]);
}

for (const viewport of [PHONE, DESKTOP]) {
  test.describe(`with the setting on, at ${viewport.width}`, () => {
    test.use({ viewport });

    test.describe("the group's leader", () => {
      test.use({ persona: "leadsB" });
      test("sees all four lists for each date", async ({ page }) => expectHostLists(page));
    });
    test.describe("a member who is not a host", () => {
      test.use({ persona: "householdPrimary" });
      test("sees who is coming, a hidden member included, and no one else", async ({ page }) => expectMemberNames(page));
    });
  });
}

test.describe("the event's own hosts, with no permission", () => {
  test.describe("the member who made it", () => {
    test.use({ persona: "twoGroups" });
    test("sees the same four lists, his hidden spouse apart from him", async ({ page }) => expectHostLists(page));
  });
  test.describe("a co-host", () => {
    test.use({ persona: "oneGroup" });
    test("sees the same four lists", async ({ page }) => expectHostLists(page));
  });
  test.describe("a co-host who is a church admin", () => {
    test.use({ persona: "admin" });
    test("sees the same four lists, the hidden member still on her own", async ({ page }) => expectHostLists(page));
  });
});

test.describe("the group's leader on the edit form", () => {
  test.use({ persona: "leadsB" });

  test("finds the setting on the whole event only, and turns it off", async ({ page }) => {
    await page.goto(dateUrl(1, "/edit"));
    const setting = page.getByRole("switch", { name: SETTING });
    await expect(setting).toBeChecked();
    await page.getByRole("combobox", { name: "Save changes for" }).click();
    await page.getByRole("option", { name: "This date only" }).click();
    await expect(setting).toHaveCount(0);
    await expect(page.getByText(WHOLE_EVENT_LINE)).toHaveCount(1);
    await page.getByRole("combobox", { name: "Save changes for" }).click();
    await page.getByRole("option", { name: "Every date" }).click();

    await page.getByRole("switch", { name: "Ask for RSVPs" }).click();
    await expect(setting).toHaveCount(0);
    await page.getByRole("switch", { name: "Ask for RSVPs" }).click();
    await setting.click();
    await expect(setting).not.toBeChecked();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL((url) => !url.pathname.endsWith("/edit"));
    expect(sql(`select show_attendee_list from public.events where id = '${EVENT}'`)).toBe("f");
  });
});

for (const viewport of [PHONE, DESKTOP]) {
  test.describe(`with the setting off, at ${viewport.width}`, () => {
    test.use({ viewport });

    test.describe("the group's leader", () => {
      test.use({ persona: "leadsB" });
      test("still sees all four lists", async ({ page }) => expectHostLists(page));
    });

    test.describe("a member whose spouse is Going", () => {
      test.use({ persona: "householdPrimary" });

      test("sees how many and no names, and the household's own answers above", async ({ page }) => {
        await page.goto(dateUrl(0));
        await expect(countLine(page)).toHaveText("5 going · 1 maybe");
        await expect(card(page).getByRole("listitem")).toHaveCount(0);
        await expectTotalsOnly(page);
        for (const { name } of [chloe, HANNAH, zoe, RUTH]) await expect(card(page)).not.toContainText(name);
        await expect(page.getByTestId("household-summary").locator("p")).toHaveText(["Going: Chloe"]);
      });

      test("sees their own answer, and no section on a date nobody is coming to", async ({ page }) => {
        await page.goto(dateUrl(2));
        await expect(page.getByRole("group", { name: "Your reply" })).toBeVisible();
        await expect(heading(page)).toHaveCount(0);
        const no = page.getByRole("group", { name: "Your reply" }).getByRole("button", { name: "Can't go" });
        const saved = page.waitForResponse((r) => r.url().includes("/rpc/rsvp_answer_set"));
        await no.click();
        // The event asks for others coming, so an answer waits for Save.
        await page.getByRole("button", { name: "Save", exact: true }).click();
        expect((await saved).ok()).toBe(true);
        await page.reload();
        await expect(page.getByTestId("household-summary").locator("p")).toHaveText(["Can't go: You"]);
        await expect(heading(page)).toHaveCount(0);
        sql(`delete from public.rsvps where event_id = '${EVENT}' and status = 'no'
          and user_id = (select id from public.profiles where email = '${PERSONAS.householdPrimary.email}')`);
      });
    });
  });
}
