import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { parseCsv } from "../lib/members/csv";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// Group B gets a weekly event Leo made, co-hosted by Isaac. On its first date
// Leo's household brings others and holds a sign-up; Hannah, his spouse, is
// hidden from the directory. Another household on the list is renamed to
// theirs. The second date has other answers. Pending is Isaac, for one test.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const EVENT = "e5540000-0000-0000-0000-000000000001";
const ITEM = "e5540000-0000-0000-0000-000000000002";
const { admin, oneGroup: isaac, twoGroups: leo, leadsB: zoe, spouse: chloe } = PERSONAS;
const HANNAH = { email: "hannah.loremsworth@example.test", name: "Hannah Loremsworth" };
const DOWNLOAD = "Download attendee list";
const PRINT = "Print attendee list";
const NOTE = "=1+1 for José";

const familyOf = (email: string) => `(select family_id from public.profiles where email = '${email}')`;
const CLEAR_SQL = `
  delete from public.events where id = '${EVENT}' or series_id = '${EVENT}';
  update public.profiles set is_unlisted = false where email = '${HANNAH.email}';
  update public.profiles set role = 'member' where email = '${isaac.email}';
  update public.family_units set family_name = 'Dummyfield' where id = ${familyOf(zoe.email)};
`;
const answers = [
  [zoe, "yes", 0], [HANNAH, "yes", 0], [leo, "yes", 0], [admin, "maybe", 0], [isaac, "no", 0],
  [chloe, "yes", 7],
] as const;
const SETUP_SQL = `
  ${CLEAR_SQL}
  update public.profiles set is_unlisted = true where email = '${HANNAH.email}';
  update public.family_units set family_name = 'loremsworth ' where id = ${familyOf(zoe.email)};
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by,
                             recurrence_frequency, recurrence_end_mode,
                             ask_head_counts, allow_others, others_limit, ask_childcare)
    select '${EVENT}', e.org_id, e.group_id, e.calendar_id, 'Harvest supper', now() + interval '3 days',
           now() + interval '3 days 1 hour', p.id, 'weekly', 'never', true, true, 5, true
    from public.events e join public.profiles p on p.email = '${leo.email}' and p.org_id = e.org_id
    where e.id = '${SUNDAY_CLASS}';
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select e.org_id, e.id, e.group_id, p.id
    from public.events e join public.profiles p on p.org_id = e.org_id
    where e.id = '${EVENT}' and p.email = '${isaac.email}';
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select e.org_id, e.id, p.id, a.status, (e.start_time at time zone o.timezone)::date + a.days
    from (values ${answers.map(([who, status, days]) => `('${who.email}', '${status}', ${days})`).join(", ")}) as a (email, status, days)
    join public.profiles p on p.email = a.email
    join public.events e on e.id = '${EVENT}' and e.org_id = p.org_id
    join public.organizations o on o.id = e.org_id;
  insert into public.event_answer_counts (org_id, event_id, occurrence_date, family_id, others_adults, others_kids, childcare_kids)
    select e.org_id, e.id, (e.start_time at time zone o.timezone)::date, p.family_id, 1, 2, 1
    from public.events e join public.organizations o on o.id = e.org_id
    join public.profiles p on p.email = '${leo.email}' and p.org_id = e.org_id
    where e.id = '${EVENT}';
  insert into public.event_answer_notes (org_id, event_id, occurrence_date, profile_id, note)
    select e.org_id, e.id, (e.start_time at time zone o.timezone)::date, p.id, '${NOTE}'
    from public.events e join public.organizations o on o.id = e.org_id
    join public.profiles p on p.email = '${zoe.email}' and p.org_id = e.org_id
    where e.id = '${EVENT}';
  insert into public.event_items (id, org_id, group_id, event_id, name, needed)
    select '${ITEM}', e.org_id, e.group_id, e.id, 'Main dish', 2 from public.events e where e.id = '${EVENT}';
  insert into public.event_item_signups (org_id, group_id, item_id, event_id, occurrence_date, family_id, signed_up_by, note)
    select e.org_id, e.group_id, '${ITEM}', e.id, (e.start_time at time zone o.timezone)::date, p.family_id, p.id, 'Lasagna'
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

const dayOf = (week: number) =>
  sql(`select ((e.start_time at time zone o.timezone)::date + ${week * 7})::text
       from public.events e join public.organizations o on o.id = e.org_id where e.id = '${EVENT}'`);
const dateUrl = (week: number) => {
  const start = sql(
    `select to_char((start_time + interval '${week * 7} days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from public.events where id = '${EVENT}'`,
  );
  return `/g/${GROUP_B}/calendar/${EVENT}?occurrence=${encodeURIComponent(start)}`;
};
const listPath = (as = "") => `/api/groups/${GROUP_B}/events/${EVENT}/attendee-list?date=${dayOf(0)}${as}`;
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const namesIn = (page: Page, list: RegExp) =>
  page.getByRole("list", { name: list }).locator("li > span:first-of-type").allTextContents();

/** The file the button gives, as rows by heading. */
async function download(page: Page) {
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, DOWNLOAD).click()]);
  const text = readFileSync(await file.path(), "utf8");
  const [headings, ...rows] = parseCsv(text).rows;
  return { name: file.suggestedFilename(), text, headings, rows: rows.map((row) => Object.fromEntries(row.map((cell, i) => [headings[i], cell]))) };
}

/** Every answer's names in the file are the names under it on the page. */
async function expectSameAsPage(page: Page, rows: Record<string, string>[]) {
  for (const [answer, list] of [["Going", /^Going \d/], ["Maybe", /^Maybe \d/], ["Can't go", /^Can't go \d/], ["No reply yet", /^No reply yet \d/]] as const) {
    const inFile = rows.filter((row) => row.Answer === answer).map((row) => row.Name);
    expect(inFile.sort(), answer).toEqual((await namesIn(page, list)).sort());
  }
}

for (const persona of ["leadsB", "twoGroups", "oneGroup"] as const) {
  test.describe(`a host: ${PERSONAS[persona].name}`, () => {
    test.use({ persona });

    test("downloads the people the page shows, each household's numbers and sign-up once", async ({ page }) => {
      await page.goto(dateUrl(0));
      const { name, text, headings, rows } = await download(page);
      expect(name).toBe(`attendee-list-harvest-supper-${dayOf(0)}.csv`);
      expect(text.charCodeAt(0)).toBe(0xfeff);
      expect(headings).toEqual([
        "Name", "Household", "Answer", "Other adults coming", "Other kids coming", "Kids needing childcare", "Note to the hosts", "What's needed",
      ]);
      await expectSameAsPage(page, rows);
      const row = (who: string) => rows.find((r) => r.Name === who)!;
      expect(row(leo.name)).toMatchObject({
        Household: "Loremsworth (Leo)", "Other adults coming": "1", "Other kids coming": "2", "Kids needing childcare": "1", "What's needed": "Main dish: Lasagna",
      });
      expect(rows.filter((r) => r["Other adults coming"] || r["What's needed"])).toHaveLength(1);
      // Hidden from the directory: by name only.
      expect(Object.entries(row(HANNAH.name)).filter(([, cell]) => cell)).toEqual([["Name", HANNAH.name], ["Answer", "Going"]]);
      expect(text).not.toContain("(Leo and");
      expect(row(zoe.name)).toMatchObject({ "Note to the hosts": `'${NOTE}` });
      expect(row(zoe.name).Household).toMatch(/^loremsworth {2}\(.*Zoe.*\)$/);
      expect(text).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}/);
    });
  });
}

test.describe("the group's leader", () => {
  test.use({ persona: "leadsB" });

  test("gets another list on another date", async ({ page }) => {
    await page.goto(dateUrl(1));
    const { name, rows } = await download(page);
    expect(name).toContain(dayOf(1));
    await expectSameAsPage(page, rows);
    expect(rows.filter((r) => r.Answer === "Going").map((r) => r.Name)).toEqual([chloe.name]);
  });

  test("prints names, households and numbers, and nothing people told the hosts", async ({ page }) => {
    await page.addInitScript(() => {
      window.print = () => document.documentElement.setAttribute("data-printed", "yes");
    });
    await page.goto(dateUrl(0));
    await button(page, PRINT).click();
    await expect(page.locator("html[data-printed]")).toHaveCount(1);
    await page.emulateMedia({ media: "print" });
    const paper = page.locator("body > .print-root");
    await expect(paper.getByRole("heading", { name: "Harvest supper" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Who's coming" })).toBeHidden();
    await expect(paper.getByRole("heading", { name: "Going · 3" })).toBeVisible();
    await expect(paper).toContainText("Loremsworth (Leo)");
    await expect(paper).toContainText(HANNAH.name);
    await expect(paper).toContainText("Others coming: 1 adult, 2 kids");
    await expect(paper).not.toContainText("Lasagna");
    await expect(paper).not.toContainText("José");
    // Counted first: the list leaves the page once it is printed.
    const pages = await paper.locator(".al-page").count();
    // Asked for A4 with margins, only the list's own page rule gives Letter with none added.
    const pdf = await page.pdf({ format: "A4", margin: { top: "1in", right: "1in", bottom: "1in", left: "1in" }, preferCSSPageSize: true });
    const sheets = pdf.toString("latin1").match(/\/MediaBox ?\[[^\]]*\]/g) ?? [];
    expect(sheets).toHaveLength(pages);
    for (const sheet of sheets) expect(sheet).toMatch(/\[0 0 612 792\]/);
  });

  test("still gets both lists of a cancelled date", async ({ page }) => {
    sql(`update public.events set event_cancelled_at = now() where id = '${EVENT}'`);
    try {
      await page.goto(dateUrl(0));
      expect((await download(page)).rows.length).toBeGreaterThan(5);
      const response = await page.request.get(listPath("&as=print"));
      expect((await response.json()).list).toMatchObject({ title: "Harvest supper", isCancelled: true });
    } finally {
      sql(`update public.events set event_cancelled_at = null where id = '${EVENT}'`);
    }
  });
});

/** No name of anyone who answered, whatever the answer's status. */
async function expectRefused(page: Page, status: number) {
  for (const as of ["", "&as=print"]) {
    const response = await page.request.get(listPath(as));
    expect(response.status()).toBe(status);
    expect(await response.text()).not.toMatch(/Loremsworth|Dummyfield|Harvest/);
  }
}

for (const [who, persona] of [["a member who is not a host", "householdPrimary"], ["a church admin who is not a host", "admin"]] as const) {
  test.describe(who, () => {
    test.use({ persona });
    test("sees neither action, and is refused", async ({ page }) => {
      await page.goto(dateUrl(0));
      await expect(page.getByRole("heading", { name: "Who's coming" })).toBeVisible();
      for (const name of [DOWNLOAD, PRINT]) await expect(button(page, name)).toHaveCount(0);
      await expectRefused(page, 403);
    });
  });
}

test.describe("someone outside the group", () => {
  test.use({ persona: "leadsC" });
  test("is refused", async ({ page }) => expectRefused(page, 403));
});

test.describe("someone signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("is refused", async ({ page }) => expectRefused(page, 401));
});

test.describe("a co-host", () => {
  test.use({ persona: "oneGroup" });

  test("who is pending again is refused", async ({ page }) => {
    sql(`update public.profiles set role = 'pending' where email = '${isaac.email}'`);
    try {
      const response = await page.request.get(listPath());
      expect(response.headers()["content-type"] ?? "").not.toContain("text/csv");
      expect(await response.text()).not.toMatch(/Loremsworth|Dummyfield/);
    } finally {
      sql(`update public.profiles set role = 'member' where email = '${isaac.email}'`);
    }
  });

  test("removed while the page is open is told so, and gets no file", async ({ page, browser, baseURL }) => {
    await page.goto(dateUrl(0));
    await expect(button(page, DOWNLOAD)).toBeVisible();
    sql(`delete from public.event_hosts where event_id = '${EVENT}'`);
    let files = 0;
    page.on("download", () => (files += 1));
    for (const name of [DOWNLOAD, PRINT]) {
      await button(page, name).click();
      await expect(page.getByText("Couldn't make the attendee list. You don't have permission to do that.")).toBeVisible();
    }
    expect(files).toBe(0);
    // Henry's page never had them: the check is the server's, not the page's.
    const other = await openAs(browser, baseURL!, "householdPrimary");
    await expectRefused(other.page, 403);
    await other.context.close();
  });
});
