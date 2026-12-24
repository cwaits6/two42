import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// A weekly Group B event Leo made, with Isaac as its co-host; neither has any
// permission. Henry and the church admin are in the group and host nothing in it.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const HOSTED = "e5450000-0000-0000-0000-000000000001";
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
const { oneGroup, twoGroups } = PERSONAS;

const CLEAR_SQL = `delete from public.events where id = '${HOSTED}';`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by,
                             recurrence_frequency, recurrence_end_mode)
    select '${HOSTED}', e.org_id, e.group_id, e.calendar_id, 'Garden day', now() + interval '3 days',
           now() + interval '3 days 1 hour', p.id, 'weekly', 'never'
    from public.events e join public.profiles p on p.email = '${twoGroups.email}' and p.org_id = e.org_id
    where e.id = '${SUNDAY_CLASS}';
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select e.org_id, e.id, e.group_id, p.id
    from public.events e join public.profiles p on p.email = '${oneGroup.email}' and p.org_id = e.org_id
    where e.id = '${HOSTED}';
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

const url = `/g/${GROUP_B}/calendar/${HOSTED}`;
const secondDate = () =>
  `${url}?occurrence=${encodeURIComponent(
    sql(`select to_char((start_time + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from public.events where id = '${HOSTED}'`),
  )}`;
const setting = (page: Page) => page.getByRole("region", { name: "Tell me about answers" });
const choice = (page: Page, name: string) => setting(page).getByRole("button", { name, exact: true });
const savedFor = (email: string) =>
  sql(`select c.choice from public.event_answer_choices c join public.profiles p on p.id = c.profile_id
       where c.event_id = '${HOSTED}' and p.email = '${email}'`);

test.describe("the member who made the event, at 390", () => {
  test.use({ persona: "twoGroups", viewport: PHONE });

  test("is on Once a day, and Each answer picked on one date shows on every date", async ({ page }) => {
    await page.goto(url);
    await expect(choice(page, "Once a day")).toHaveAttribute("aria-pressed", "true");
    await expect(setting(page).getByText("Only for you. Other hosts choose their own. For every date of this event.")).toBeVisible();
    await expect(setting(page).getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings#event-notices");

    await page.goto(secondDate());
    await choice(page, "Each answer").click();
    await expect.poll(() => savedFor(twoGroups.email)).toBe("each");
    await page.goto(url);
    await expect(choice(page, "Each answer")).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("the co-host, at 1280", () => {
  test.use({ persona: "oneGroup", viewport: WIDE });

  test("has a choice of their own, and Off leaves the other host's alone", async ({ page }) => {
    await page.goto(url);
    await expect(choice(page, "Once a day")).toHaveAttribute("aria-pressed", "true");
    await choice(page, "Off").click();
    await expect.poll(() => savedFor(oneGroup.email)).toBe("off");
    await expect(setting(page).getByText(/^You get/)).toHaveCount(0);
    await page.reload();
    await expect(choice(page, "Off")).toHaveAttribute("aria-pressed", "true");
    expect(savedFor(twoGroups.email)).toBe("each");
  });

  test("goes back to the saved choice when a save fails", async ({ page }) => {
    await page.goto(url);
    await page.route("**/rpc/event_answer_choice_set", (route) => route.abort());
    await choice(page, "Each answer").click();
    await expect(setting(page).getByText("Couldn't save your choice. Try again.")).toBeVisible();
    await expect(choice(page, "Off")).toHaveAttribute("aria-pressed", "true");
    expect(savedFor(oneGroup.email)).toBe("off");
  });

  test("has no choice on an event they do not host", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/calendar/${SUNDAY_CLASS}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(setting(page)).toHaveCount(0);
  });
});

for (const [who, persona, viewport] of [
  ["a member who is no host, at 390", "householdPrimary", PHONE],
  ["a church admin who is no host, at 1280", "admin", WIDE],
] as const) {
  test.describe(who, () => {
    test.use({ persona, viewport });

    test("sees who hosts the event and no choice", async ({ page }) => {
      await page.goto(url);
      await expect(page.getByRole("heading", { name: "Hosted by" })).toBeVisible();
      await expect(setting(page)).toHaveCount(0);
    });
  });
}
