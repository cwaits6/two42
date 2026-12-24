import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// Zoe, who leads Group B, changes a one-time event of Leo's with a note while
// Isaac and Chloe are Going and Henry can't go. Nobody has a phone, and Chloe
// turns both switches for Changes and cancellations off, so only Isaac is told,
// by an email that counts as sent and goes nowhere: his address takes no mail.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const EVENT = "e5430000-0000-0000-0000-000000000001";
const NOTE = "The hall is being painted.\nPark behind the library.";
const { leadsB, oneGroup, householdPrimary, spouse, twoGroups } = PERSONAS;
const PHONE = { width: 390, height: 844 };

const switches = (on: boolean) => `
  update public.notification_choices c set push_changes = ${on}, email_changes = ${on}
  from public.profiles p where p.id = c.profile_id and p.email = '${spouse.email}';`;
const setRole = (role: "pending" | "member") => `update public.profiles set role = '${role}' where email = '${oneGroup.email}';`;
const CLEAR_SQL = `delete from public.events where id = '${EVENT}'; ${switches(true)} ${setRole("member")}`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, description, location, start_time, end_time, created_by)
    select '${EVENT}', e.org_id, e.group_id, e.calendar_id, 'Lantern walk', 'Bring a lantern.', 'Church hall',
           date_trunc('day', now()) + interval '9 days 18 hours', date_trunc('day', now()) + interval '9 days 19 hours', p.id
    from public.events e join public.profiles p on p.email = '${twoGroups.email}' and p.org_id = e.org_id
    where e.id = '${SUNDAY_CLASS}';
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select e.org_id, e.id, p.id, case when p.email = '${householdPrimary.email}' then 'no' else 'yes' end,
           (e.start_time at time zone o.timezone)::date
    from public.events e
    join public.organizations o on o.id = e.org_id
    join public.profiles p on p.org_id = e.org_id and p.email in ('${oneGroup.email}', '${spouse.email}', '${householdPrimary.email}')
    where e.id = '${EVENT}';
  ${switches(false)}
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
const notes = (page: Page) => page.getByRole("region", { name: /^Note from / });
const question = (page: Page) => page.getByRole("dialog", { name: "Tell people about this change?" });

async function opensWithoutNote(page: Page) {
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Lantern walk" })).toBeVisible();
  await expect(notes(page)).toHaveCount(0);
  await expect(page.getByText("Park behind the library.")).toHaveCount(0);
}

test.describe("the leader", () => {
  test.use({ persona: "leadsB" });

  test("is asked only when the time or the place changes, and closing the question saves nothing", async ({ page }) => {
    await page.goto(`${url}/edit`);
    await page.getByLabel("Location").fill("Library");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(question(page).getByRole("switch")).toBeChecked();
    await question(page).getByRole("button", { name: "Keep editing" }).click();
    await expect(question(page)).toHaveCount(0);
    await expect(page.getByLabel("Location")).toHaveValue("Library");
    expect(sql(`select location from public.events where id = '${EVENT}'`)).toBe("Church hall");
  });

  test("saves with a note, which goes to the people who can be told", async ({ page }) => {
    await page.goto(`${url}/edit`);
    await page.getByLabel("Location").fill("Library");
    await page.getByRole("button", { name: "Save changes" }).click();
    await question(page).getByLabel("Note (optional)").fill(NOTE);
    await question(page).getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Event saved.")).toBeVisible();
    expect(sql(`select location from public.events where id = '${EVENT}'`)).toBe("Library");
  });
});

test.describe("a member who was told", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("reads the whole note and who wrote it", async ({ page }) => {
    await page.goto(url);
    await expect(notes(page)).toHaveCount(1);
    await expect(notes(page).getByRole("heading", { name: new RegExp(`^Note from ${leadsB.name}, `) })).toBeVisible();
    await expect(notes(page)).toContainText("The hall is being painted.");
    await expect(notes(page)).toContainText("Park behind the library.");
  });

  test("still sees it, and is still Going, once the event moves to another day", async ({ page }) => {
    sql(`update public.events set start_time = start_time + interval '1 day', end_time = end_time + interval '1 day' where id = '${EVENT}'`);
    await page.goto(url);
    await expect(notes(page)).toHaveCount(1);
    await expect(page.getByText("Going: You")).toBeVisible();
  });

  test("no longer sees it while pending", async ({ page }) => {
    sql(setRole("pending"));
    try {
      await page.goto(url);
      await expect(page.getByText("Park behind the library.")).toHaveCount(0);
    } finally {
      sql(setRole("member"));
    }
    await page.goto(url);
    await expect(notes(page)).toHaveCount(1);
  });
});

for (const [who, persona] of [
  ["a member who can't go", "householdPrimary"],
  ["a member who is Going and turned both switches off", "spouse"],
  ["the leader who wrote it", "leadsB"],
  ["the host who made the event and was not told", "twoGroups"],
  ["a church admin who was not told", "admin"],
] as const) {
  test.describe(who, () => {
    test.use({ persona });

    test("does not see the note", async ({ page }) => opensWithoutNote(page));
  });
}
