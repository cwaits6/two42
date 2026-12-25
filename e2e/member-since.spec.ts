import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B } from "./fixtures/personas";

// Ruth's Member since in Group B is Sep 12 2015, set by Zoe, who leads the
// group. Caleb has a date there too and hides his details. Isaac and Leo are
// members of Group B; Leo is in Group C as well. The hooks write the two dates
// and hide Caleb, then put back the rows that were there and list him again.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const ZOE = "a0000000-0000-0000-0000-000000000116";
const CALEB = "a0000000-0000-0000-0000-000000000117";
const RUTH = "a0000000-0000-0000-0000-000000000120";
const RUTH_NAME = "Ruth Fixtureton";
const CALEB_NAME = "Caleb Dummyfield";

const CLEAR_SQL = `
  delete from public.group_member_since s using public.group_members gm
    where gm.id = s.group_member_id and gm.group_id = '${GROUP_B}'
      and gm.profile_id in ('${RUTH}', '${CALEB}');
  update public.profiles set is_unlisted = false where id = '${CALEB}';
`;
const SET_SQL = `
  ${CLEAR_SQL}
  insert into public.group_member_since
      (group_member_id, group_id, org_id, since_year, since_month, since_day, origin, changed_by)
    select gm.id, gm.group_id, gm.org_id, 2015, 9, 12, 'set', '${ZOE}'
    from public.group_members gm
    where gm.group_id = '${GROUP_B}' and gm.profile_id in ('${RUTH}', '${CALEB}');
  update public.profiles set is_unlisted = true where id = '${CALEB}';
`;

function runSql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A", "-c", sql],
    { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" },
  ).trim();
}

// The two rows as they were, as JSON, to put back afterwards.
let before: string | null = null;

test.beforeAll(() => {
  before = runSql(`
    select coalesce(json_agg(s), '[]') from public.group_member_since s
      join public.group_members gm on gm.id = s.group_member_id
      where gm.group_id = '${GROUP_B}' and gm.profile_id in ('${RUTH}', '${CALEB}');
  `);
  runSql(SET_SQL);
});
test.afterAll(() => {
  if (before === null) return;
  runSql(`
    ${CLEAR_SQL}
    insert into public.group_member_since
      select * from json_populate_recordset(null::public.group_member_since, $rows$${before}$rows$);
  `);
});

type DatesRow = {
  profile_id: string;
  since_year: number | null;
  since_month: number | null;
  since_origin: string | null;
  changed_by: string | null;
  joined_year: number | null;
  joined_month: number | null;
};

/** The rows of every answer the page gets about the group's dates. */
function datesAnswers(page: Page) {
  const reads: Promise<DatesRow[]>[] = [];
  page.on("response", (response) => {
    if (response.request().method() === "OPTIONS" || !response.url().includes("/rpc/group_member_dates")) return;
    reads.push(response.json().then((rows) => rows as DatesRow[], () => []));
  });
  return async () => (await Promise.all(reads)).flat();
}

async function openEntry(page: Page, name: string) {
  await page.getByLabel("Search members").fill(name.split(" ")[0]);
  await page.getByRole("button", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

/** Opens Ruth and waits for the date, so the group's dates are on the page before checking for an absence. */
async function waitForDates(page: Page) {
  await openEntry(page, RUTH_NAME);
  await expect(page.getByRole("main").getByText("Member since Sep 2015", { exact: true })).toBeVisible();
  const back = page.getByRole("button", { name: "Back to the list" });
  if (await back.isVisible()) await back.click();
}

const scopeControl =(page: Page) => page.getByRole("combobox", { name: "Show people from" });

for (const width of [390, 1280]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } });

    test.describe("a member of the group", () => {
      test.use({ persona: "oneGroup" });

      test("sees the month and year, and gets nothing a leader gets", async ({ page }) => {
        const answers = datesAnswers(page);
        await page.goto(`/g/${GROUP_B}/directory`);
        await openEntry(page, RUTH_NAME);
        const main = page.getByRole("main");
        await expect(main.getByText("Member since Sep 2015", { exact: true })).toBeVisible();
        await expect(main.getByText(/Sep 12|Joined two42|Set by/)).toHaveCount(0);

        const rows = await answers();
        expect(rows.find((row) => row.profile_id === RUTH)).toMatchObject({ since_year: 2015, since_month: 9 });
        for (const row of rows) {
          expect([row.since_origin, row.changed_by, row.joined_year, row.joined_month]).toEqual([null, null, null, null]);
        }
      });

      test("sees no date for someone who hides their details", async ({ page }) => {
        const answers = datesAnswers(page);
        await page.goto(`/g/${GROUP_B}/directory`);
        await waitForDates(page);
        await openEntry(page, CALEB_NAME);
        await expect(page.getByRole("main").getByText(/Member since|Joined two42/)).toHaveCount(0);
        const rows = await answers();
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.map((row) => row.profile_id)).not.toContain(CALEB);
      });
    });

    test.describe("a member of two groups", () => {
      test.use({ persona: "twoGroups" });

      test("sees the date only while the directory shows that one group", async ({ page }) => {
        const answers = datesAnswers(page);
        await page.goto("/directory");
        await expect(scopeControl(page)).toContainText("All my groups");
        await openEntry(page, RUTH_NAME);
        await expect(page.getByRole("main").getByText(/Member since/)).toHaveCount(0);
        expect(await answers()).toEqual([]);

        await page.goto(`/g/${GROUP_B}/directory`);
        await expect(scopeControl(page)).toContainText("This group");
        await openEntry(page, RUTH_NAME);
        await expect(page.getByRole("main").getByText("Member since Sep 2015", { exact: true })).toBeVisible();
      });
    });

    test.describe("the group's leader", () => {
      test.use({ persona: "leadsB" });

      test("also sees when the person joined two42 and who set the date", async ({ page }) => {
        await page.goto(`/g/${GROUP_B}/directory`);
        await openEntry(page, RUTH_NAME);
        const main = page.getByRole("main");
        await expect(main.getByText("Member since Sep 2015", { exact: true })).toBeVisible();
        await expect(main.getByText(/^Joined two42 [A-Z][a-z]{2} \d{4}$/)).toBeVisible();

        await page.goto(`/g/${GROUP_B}/directory`);
        await page.getByRole("button", { name: "Edit members" }).click();
        await page.getByRole("button", { name: `Edit ${RUTH_NAME}` }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.getByLabel("Day (optional)")).toHaveValue("12");
        await expect(dialog.getByText("Set by Zoe Dummyfield")).toBeVisible();
      });

      test("sees no date for someone who hides their details", async ({ page }) => {
        await page.goto(`/g/${GROUP_B}/directory`);
        await waitForDates(page);
        await openEntry(page, CALEB_NAME);
        await expect(page.getByRole("main").getByText(/Member since|Joined two42/)).toHaveCount(0);
      });
    });
  });
}
