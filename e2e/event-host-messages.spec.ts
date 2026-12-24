import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// A weekly Group B event with Isaac as its co-host, who has no permission; Zoe
// leads the group. Henry is the only one who answered Maybe to its first date.
// Chloe, his spouse, and the church admin are in the group and host nothing.
// The last tests cancel that date, then restore it.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const HOSTED = "e5460000-0000-0000-0000-000000000001";
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
const { oneGroup, householdPrimary } = PERSONAS;
const BODY = "Bring a folding chair.\nThe gate opens at 9.";

const CLEAR_SQL = `delete from public.events where id = '${HOSTED}';`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time,
                             recurrence_frequency, recurrence_end_mode)
    select '${HOSTED}', org_id, group_id, calendar_id, 'Garden day', now() + interval '3 days',
           now() + interval '3 days 1 hour', 'weekly', 'never'
    from public.events where id = '${SUNDAY_CLASS}';
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select e.org_id, e.id, e.group_id, p.id
    from public.events e join public.profiles p on p.email = '${oneGroup.email}' and p.org_id = e.org_id
    where e.id = '${HOSTED}';
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select e.org_id, e.id, p.id, 'maybe', (e.start_time at time zone o.timezone)::date
    from public.events e join public.organizations o on o.id = e.org_id
      join public.profiles p on p.email = '${householdPrimary.email}' and p.org_id = e.org_id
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
const dateUrl = (weeks: number) =>
  `${url}?occurrence=${encodeURIComponent(
    sql(`select to_char((start_time + interval '${weeks * 7} days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from public.events where id = '${HOSTED}'`),
  )}`;
const button = (page: Page) => page.getByRole("button", { name: "Send a message", exact: true });
const sent = (page: Page) => page.getByRole("region", { name: "Sent messages" });
const received = (page: Page) => page.getByRole("region", { name: "Messages from hosts" });
const loaded = (page: Page) => expect(page.getByRole("heading", { name: "Garden day", level: 1 })).toBeVisible();

test.describe("the co-host, at 390", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("sends to the one person who answered Maybe, and reads it under Sent messages on that date only", async ({ page }) => {
    await page.goto(dateUrl(0));
    await expect(sent(page)).toHaveCount(0);
    await button(page).click();
    const form = page.getByRole("dialog");
    await expect(form.getByText(oneGroup.email)).toBeVisible();
    await form.getByRole("button", { name: "Maybe", exact: true }).click();
    await expect(form.getByText("1 person will get this.")).toBeVisible();
    await form.getByLabel("Message").fill(BODY);
    await form.getByRole("button", { name: "Send to 1 person" }).click();
    await expect(page.getByText("Sent to 1 person.")).toBeVisible();
    await expect(sent(page).getByText(/^To Maybe · 1 person · Isaac Seedly · /)).toBeVisible();
    await expect(sent(page)).toContainText("Bring a folding chair.");
    await expect(sent(page)).not.toContainText("Henry");

    await page.goto(dateUrl(1));
    await loaded(page);
    await expect(button(page)).toBeVisible();
    await expect(sent(page)).toHaveCount(0);
  });
});

test.describe("the group's leader, at 1280", () => {
  test.use({ persona: "leadsB", viewport: WIDE });

  test("reads the co-host's message in the same list, and can send", async ({ page }) => {
    await page.goto(dateUrl(0));
    await expect(sent(page).getByText(/^To Maybe · 1 person · Isaac Seedly · /)).toBeVisible();
    await expect(button(page)).toBeVisible();
    await expect(received(page)).toHaveCount(0);
  });
});

for (const [at, viewport] of [["390", PHONE], ["1280", WIDE]] as const) {
  test.describe(`the members, at ${at}`, () => {
    test.use({ viewport });

    test("the one it was sent to reads it, with who sent it and no number", async ({ browser, baseURL }) => {
      const { context, page } = await openAs(browser, baseURL!, "householdPrimary");
      await page.setViewportSize(viewport);
      // The address an email carries, whose day the server looks up again.
      const id = sql(`select id from public.event_messages where event_id = '${HOSTED}'`);
      await page.goto(`${dateUrl(1)}&message=${id}`);
      await expect(received(page).getByText(/^Isaac Seedly · /)).toBeVisible();
      await expect(received(page)).toContainText("The gate opens at 9.");
      await expect(received(page)).not.toContainText(/Maybe|person/);
      await expect(page).not.toHaveURL(/message=/);
      await expect(button(page)).toHaveCount(0);
      await expect(sent(page)).toHaveCount(0);
      await context.close();
    });

    for (const persona of ["spouse", "admin"] as const) {
      test(`the ${persona}, who was not sent it, sees no sign of it`, async ({ browser, baseURL }) => {
        const { context, page } = await openAs(browser, baseURL!, persona);
        await page.setViewportSize(viewport);
        await page.goto(dateUrl(0));
        await loaded(page);
        await expect(page.getByRole("heading", { name: "Hosted by" })).toBeVisible();
        await expect(received(page)).toHaveCount(0);
        await expect(sent(page)).toHaveCount(0);
        await expect(button(page)).toHaveCount(0);
        await expect(page.getByText("folding chair")).toHaveCount(0);
        const response = await page.request.post(`/api/events/${HOSTED}/messages`, {
          data: {
            date: sql(`select sent_for from public.event_messages where event_id = '${HOSTED}'`),
            choice: "everyone",
            message: "Not a host",
            requestId: "e5460000-0000-4000-8000-000000000009",
          },
        });
        expect(response.status()).toBe(403);
        await context.close();
      });
    }
  });
}

test.describe("once the date is cancelled", () => {
  const DURING = "Come at 10 anyway.";
  /** Cancels or restores the first date as the co-host. */
  const asCoHost = (action: "event_cancel" | "event_restore") =>
    sql(`select set_config('request.jwt.claims', json_build_object('sub', p.id)::text, true)
           from public.profiles p where p.email = '${oneGroup.email}';
         select public.${action}(e.id, (e.start_time at time zone o.timezone)::date)
           from public.events e join public.organizations o on o.id = e.org_id where e.id = '${HOSTED}';`);

  test("a host still sends and reads, the one it went to still reads, and nobody else sees a sign of it", async ({ browser, baseURL }) => {
    const date = dateUrl(0);
    asCoHost("event_cancel");
    const host = await openAs(browser, baseURL!, "oneGroup");
    await host.page.goto(date);
    await expect(host.page.getByRole("heading", { name: "This date is cancelled." })).toBeVisible();
    await expect(sent(host.page)).toContainText("Bring a folding chair.");
    await button(host.page).click();
    const form = host.page.getByRole("dialog");
    await form.getByRole("button", { name: "Maybe", exact: true }).click();
    await form.getByLabel("Message").fill(DURING);
    await form.getByRole("button", { name: "Send to 1 person" }).click();
    await expect(sent(host.page)).toContainText(DURING);

    const reader = await openAs(browser, baseURL!, "householdPrimary");
    const id = sql(`select id from public.event_messages where event_id = '${HOSTED}' and body = '${DURING}'`);
    await reader.page.goto(`${url}?message=${id}`);
    await expect(reader.page.getByRole("heading", { name: "This date is cancelled." })).toBeVisible();
    await expect(received(reader.page)).toContainText(DURING);
    await expect(received(reader.page)).toContainText("Bring a folding chair.");
    await expect(button(reader.page)).toHaveCount(0);

    const other = await openAs(browser, baseURL!, "spouse");
    await other.page.goto(date);
    await expect(other.page.getByRole("heading", { name: "This date is cancelled." })).toBeVisible();
    await expect(received(other.page)).toHaveCount(0);
    await expect(sent(other.page)).toHaveCount(0);
    await expect(button(other.page)).toHaveCount(0);

    asCoHost("event_restore");
    await host.page.goto(date);
    await loaded(host.page);
    await expect(host.page.getByRole("heading", { name: "This date is cancelled." })).toHaveCount(0);
    await expect(sent(host.page)).toContainText(DURING);
    await expect(sent(host.page)).toContainText("Bring a folding chair.");
    for (const { context } of [host, reader, other]) await context.close();
  });
});
