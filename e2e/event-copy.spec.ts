import { execFileSync } from "node:child_process";
import { crc32, deflateSync } from "node:zlib";
import { DateTime } from "luxon";
import type { Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS, type PersonaKey } from "./fixtures/personas";

// Group B gets a past supper Zoe made, a weekly event Leo made with one date
// saved on its own, a cancelled event and a weekly event whose first date was
// deleted. Isaac co-hosts the first two and Henry holds Manage calendar. Zoe
// and Henry copy them through the page; nobody else is offered a copy.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const ZONE = "America/New_York";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const SUPPER = "e5520000-0000-0000-0000-000000000001";
const WEEKLY = "e5520000-0000-0000-0000-000000000002";
const OWN_DATE = "e5520000-0000-0000-0000-000000000003";
const CANCELLED = "e5520000-0000-0000-0000-000000000004";
const GONE_FIRST = "e5520000-0000-0000-0000-000000000005";
const QUESTION = "e5520000-0000-0000-0000-0000000000a1";
const { householdPrimary: henry, leadsB: zoe, oneGroup: isaac, spouse: chloe, twoGroups: leo } = PERSONAS;
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
const NOT_ALL_COPIED = "Event added, but not everything was copied. Check the event's page.";

const today = DateTime.now().setZone(ZONE).startOf("day");
const at = (days: number, clock: string) => {
  const [hour, minute] = clock.split(":").map(Number);
  return today.plus({ days }).set({ hour, minute }).toUTC().toISO()!;
};
const day = (days: number) => today.plus({ days }).toISODate()!;
const shown = (iso: string) => DateTime.fromISO(iso.replace(" ", "T")).setZone(ZONE).toFormat("yyyy-MM-dd HH:mm");

const profile = (email: string) => `(select id from public.profiles where email = '${email}')`;
const TITLES = ["Autumn supper", "Trail walk", "Trail walk, long way", "Kite day", "Early walk"];
const CLEAR_SQL = `
  delete from public.events where group_id = '${GROUP_B}' and title in (${TITLES.map((title) => `'${title}'`).join(",")});
  delete from public.group_member_permissions where group_id = '${GROUP_B}' and profile_id = ${profile(henry.email)};
`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    select org_id, '${GROUP_B}', id, 'calendar' from public.profiles where email = '${henry.email}';
  insert into public.events (id, org_id, group_id, calendar_id, title, description, location, start_time, end_time, created_by,
                             recurrence_frequency, recurrence_end_mode, recurrence_until, spot_limit, reply_by, ask_food_needs,
                             show_maker_as_host, parking, event_cancelled_at, contact_profile_id)
    select e.id::uuid, s.org_id, s.group_id, s.calendar_id, e.title, e.description, e.location, e.start_time::timestamptz, e.end_time::timestamptz,
           e.maker, e.frequency, e.end_mode, e.until::timestamptz, e.spots, e.reply_by::timestamptz, e.food, e.maker_shows, e.parking,
           e.cancelled::timestamptz, null
    from public.events s, (values
      ('${SUPPER}', 'Autumn supper', 'Soup and bread.', 'Fellowship Hall', '${at(-10, "18:00")}', '${at(-10, "20:30")}', ${profile(zoe.email)},
       null, null, null, 12, '${at(-12, "17:00")}', true, false, 'Lot behind the hall', null),
      ('${WEEKLY}', 'Trail walk', null, 'North gate', '${at(3, "09:00")}', '${at(3, "10:00")}', ${profile(leo.email)},
       'weekly', 'until', '${at(60, "00:00")}', null, null, false, true, null, null),
      ('${CANCELLED}', 'Kite day', null, 'The green', '${at(5, "14:00")}', '${at(5, "15:00")}', ${profile(leo.email)},
       null, null, null, null, null, false, true, null, now()::text),
      ('${GONE_FIRST}', 'Early walk', null, null, '${at(2, "07:00")}', '${at(2, "08:00")}', ${profile(leo.email)},
       'weekly', 'never', null, null, null, false, true, null, null)
    ) as e (id, title, description, location, start_time, end_time, maker, frequency, end_mode, until, spots, reply_by, food, maker_shows, parking, cancelled)
    where s.id = '${SUNDAY_CLASS}';
  update public.events set contact_profile_id = created_by where id = '${WEEKLY}';
  insert into public.events (id, org_id, group_id, calendar_id, title, location, start_time, end_time, created_by, series_id, series_occurrence_date, is_cancelled)
    select d.id::uuid, e.org_id, e.group_id, e.calendar_id, d.title, d.location, d.start_time::timestamptz, d.end_time::timestamptz, e.created_by, e.id, d.slot::timestamptz, d.gone
    from (values
      ('${OWN_DATE}', '${WEEKLY}', 'Trail walk, long way', 'South gate', '${at(10, "13:00")}', '${at(10, "15:00")}', '${at(10, "09:00")}', false),
      (gen_random_uuid()::text, '${GONE_FIRST}', 'Early walk', null, '${at(2, "07:00")}', '${at(2, "08:00")}', '${at(2, "07:00")}', true)
    ) as d (id, series, title, location, start_time, end_time, slot, gone)
    join public.events e on e.id = d.series::uuid;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select org_id, id, group_id, ${profile(isaac.email)} from public.events where id in ('${SUPPER}', '${WEEKLY}');
  insert into public.event_questions (id, org_id, event_id, kind, prompt, is_required, position)
    select '${QUESTION}', org_id, id, 'choice', 'Which soup?', true, 1 from public.events where id = '${SUPPER}';
  insert into public.event_question_choices (org_id, question_id, label, position)
    select org_id, '${QUESTION}', c.label, c.position from public.events, (values ('Tomato', 1), ('Leek', 2)) c (label, position) where id = '${SUPPER}';
  insert into public.event_items (org_id, group_id, event_id, occurrence_date, name, needed, created_at)
    select e.org_id, e.group_id, e.id, i.day::date, i.name, i.needed, now() + i.place * interval '1 second'
    from (values
      ('${SUPPER}', '${day(-10)}', 'Chili', 2, 1), ('${SUPPER}', '${day(-10)}', 'Napkins', 1, 2),
      ('${WEEKLY}', null, 'Water', 3, 1), ('${WEEKLY}', '${day(10)}', 'Lunch', 1, 2)
    ) as i (event, day, name, needed, place) join public.events e on e.id = i.event::uuid;
  -- An ended date takes no answers, so these go in past the trigger that says so.
  set local session_replication_role = replica;
  insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id, note)
    select org_id, group_id, event_id, id, occurrence_date, ${profile(chloe.email)}, 'Mild' from public.event_items where event_id = '${SUPPER}' and name = 'Chili';
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select org_id, id, ${profile(chloe.email)}, 'yes', '${day(-10)}' from public.events where id = '${SUPPER}';
  set local session_replication_role = origin;
`;

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-Atq", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

/** A plain landscape picture, as a person would pick it. */
function picture() {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const [width, height] = [320, 180];
  // Each row starts with its filter type, which must be 0 to 4.
  const rows = Buffer.alloc((width + 1) * height, 0x90);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0], 8);
  const buffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { name: "picked.png", mimeType: "image/png", buffer };
}

const files = (eventId: string) =>
  sql(`select name from storage.objects where bucket_id = 'event-images' and split_part(name, '/', 3) = '${eventId}' order by name;`)
    .split("\n")
    .filter(Boolean);
/** Everything stored about an event, to show that copying it changed nothing. */
const stored = (eventId: string) =>
  sql(`select jsonb_build_object(
    'event', (select to_jsonb(e) from public.events e where id = '${eventId}'),
    'hosts', (select jsonb_agg(h.profile_id order by h.profile_id) from public.event_hosts h where event_id = '${eventId}'),
    'items', (select jsonb_agg(to_jsonb(i) order by i.created_at) from public.event_items i where event_id = '${eventId}'),
    'signups', (select jsonb_agg(to_jsonb(s)) from public.event_item_signups s where event_id = '${eventId}'),
    'answers', (select jsonb_agg(to_jsonb(r)) from public.rsvps r where event_id = '${eventId}'));`);
const count = (title: string) => Number(sql(`select count(*) from public.events where group_id = '${GROUP_B}' and title = '${title}'`));
const itemsOf = (eventId: string) =>
  sql(`select name || ' ' || needed || ' ' || coalesce(occurrence_date::text, 'every') from public.event_items where event_id = '${eventId}' order by created_at;`)
    .split("\n")
    .filter(Boolean);

const eventUrl = (eventId: string, slot?: string) =>
  `/g/${GROUP_B}/calendar/${eventId}${slot ? `?occurrence=${encodeURIComponent(slot)}` : ""}`;
const copyUrl = (eventId: string) => `/g/${GROUP_B}/calendar/new?copy=${eventId}`;
const copyLink = (page: Page) => page.getByRole("button", { name: "Make a copy" });
const time = (page: Page, name: "Start time" | "End time") => page.getByRole("group", { name });
const needed = (page: Page) => page.getByRole("region", { name: "What's needed" });
const item = (page: Page, name: string) => needed(page).getByRole("listitem", { name, exact: true });

async function openCopy(page: Page, eventId: string, slot?: string) {
  await page.goto(eventUrl(eventId, slot));
  await copyLink(page).click();
  await expect(page.getByRole("heading", { name: "Add event", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Title")).toBeVisible();
}

const save = (page: Page) => page.getByRole("button", { name: "Save event" }).click();
/** Saves and gives the new event's id. */
async function saved(page: Page): Promise<string> {
  await save(page);
  await page.waitForURL(/\/calendar\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

test.beforeAll(async ({ browser, baseURL }) => {
  sql(SETUP_SQL);
  const { context, page } = await openAs(browser, baseURL!, "leadsB");
  await page.goto(`${eventUrl(SUPPER)}/edit`);
  await page.getByTestId("cover-photo-input").setInputFiles(picture());
  const step = page.getByRole("dialog", { name: "Crop photo" });
  await step.getByRole("button", { name: "Save photo" }).click();
  await expect(step).toHaveCount(0);
  await page.getByLabel("Photo description").fill("A long table");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL((url) => url.pathname === eventUrl(SUPPER));
  await context.close();
});

test.afterAll(async ({ browser, baseURL }) => {
  sql(CLEAR_SQL);
  const { context, page } = await openAs(browser, baseURL!, "leadsB");
  await page.request.post("/api/events/photos/clean-up");
  await context.close();
});

for (const [who, may] of [["leadsB", true], ["householdPrimary", true], ["oneGroup", false], ["spouse", false]] as [PersonaKey, boolean][]) {
  test(`${PERSONAS[who].name} ${may ? "can copy" : "can't copy"} an event`, async ({ browser, baseURL }) => {
    const { context, page } = await openAs(browser, baseURL!, who);
    for (const id of [SUPPER, WEEKLY, CANCELLED]) {
      await page.goto(eventUrl(id));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(copyLink(page)).toHaveCount(may ? 1 : 0);
    }
    await page.goto(copyUrl(SUPPER));
    await expect(page.getByRole("heading", { name: may ? "Add event" : "Page not found", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title")).toHaveCount(may ? 1 : 0);
    await context.close();
  });
}

test.describe("the person who made a past event, at 1280", () => {
  test.use({ persona: "leadsB", viewport: WIDE });

  test("copies it whole, once a date is chosen, and leaves the first one as it was", async ({ page }) => {
    const before = stored(SUPPER);
    await openCopy(page, SUPPER);
    await expect(page.getByLabel("Title")).toHaveValue("Autumn supper");
    await expect(page.getByLabel("Description", { exact: true })).toHaveValue("Soup and bread.");
    await expect(page.getByLabel("Location", { exact: true })).toHaveValue("Fellowship Hall");
    await expect(page.getByLabel("Parking")).toHaveValue("Lot behind the hall");
    await expect(time(page, "Start time").getByLabel("Date")).toHaveValue("");
    await expect(time(page, "Start time").getByLabel("Time")).toHaveValue("18:00");
    await expect(time(page, "End time").getByLabel("Date")).toHaveValue("");
    await expect(page.getByRole("switch", { name: "Show me as a host" })).not.toBeChecked();
    await expect(page.getByRole("switch", { name: "Tell the group" })).toBeChecked();
    await expect(needed(page).getByRole("listitem")).toHaveText(["Chili2 needed", "Napkins1 needed"]);
    await expect(needed(page).getByRole("button")).toHaveCount(0);

    await save(page);
    await expect(page.getByText("Choose a date.")).toBeVisible();
    expect(count("Autumn supper")).toBe(1);

    await time(page, "Start time").getByLabel("Date").fill(day(20));
    await expect(time(page, "End time").getByLabel("Date")).toHaveValue(day(20));
    const id = await saved(page);

    expect(shown(sql(`select to_char(start_time at time zone 'UTC', 'YYYY-MM-DD HH24:MI"Z"') from public.events where id = '${id}'`))).toBe(`${day(20)} 18:00`);
    expect(shown(sql(`select to_char(end_time at time zone 'UTC', 'YYYY-MM-DD HH24:MI"Z"') from public.events where id = '${id}'`))).toBe(`${day(20)} 20:30`);
    expect(
      sql(`select concat_ws(',', spot_limit, coalesce(reply_by::text, 'none'), ask_food_needs, parking, show_maker_as_host,
             (select string_agg(q.prompt || ' ' || q.is_required, ';') from public.event_questions q where q.event_id = e.id),
             (select count(*) from public.rsvps where event_id = e.id),
             (select count(*) from public.event_item_signups where event_id = e.id))
           from public.events e where id = '${id}'`),
    ).toBe("12,none,t,Lot behind the hall,f,Which soup? true,0,0");
    expect(itemsOf(id)).toEqual([`Chili 2 ${day(20)}`, `Napkins 1 ${day(20)}`]);
    await expect(page.getByRole("img", { name: "A long table" })).toBeVisible();
    await expect(page.getByRole("link", { name: isaac.name }).or(page.getByText(isaac.name)).first()).toBeVisible();
    expect(files(id)).toHaveLength(1);
    expect(stored(SUPPER)).toBe(before);

    await item(page, "Napkins").getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("dialog").getByLabel("Number needed").fill("4");
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    await expect(item(page, "Napkins")).toContainText("0 of 4");
    expect(stored(SUPPER)).toBe(before);
  });

  test("copies it again after the browser's Back", async ({ page }) => {
    await openCopy(page, SUPPER);
    const ids: string[] = [];
    for (const days of [27, 28]) {
      await time(page, "Start time").getByLabel("Date").fill(day(days));
      ids.push(await saved(page));
      await expect(page.getByRole("heading", { name: "Autumn supper", level: 1 })).toBeVisible();
      await page.goBack();
      await expect(time(page, "Start time").getByLabel("Date")).toHaveValue("");
    }
    expect(ids[1]).not.toBe(ids[0]);
    for (const id of ids) {
      expect(sql(`select prompt from public.event_questions where event_id = '${id}'`)).toBe("Which soup?");
    }
  });

  test("makes nothing by leaving the form", async ({ page }) => {
    const held = count("Autumn supper");
    await openCopy(page, SUPPER);
    await time(page, "Start time").getByLabel("Date").fill(day(21));
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Title")).toHaveCount(0);
    expect(count("Autumn supper")).toBe(held);
  });

  test("is told when an item wasn't copied", async ({ page }) => {
    await openCopy(page, SUPPER);
    await time(page, "Start time").getByLabel("Date").fill(day(22));
    await page.route("**/rest/v1/rpc/event_item_add", (route) =>
      route.request().postDataJSON()._name === "Chili"
        ? route.fulfill({ status: 403, json: { code: "42501", message: "refused", details: null, hint: null } })
        : route.continue(),
    );
    const id = await saved(page);
    await expect(page.getByText(NOT_ALL_COPIED)).toBeVisible();
    expect(itemsOf(id)).toEqual([`Napkins 1 ${day(22)}`]);
  });

  test("adds one event when the first save's answer is lost", async ({ page }) => {
    const held = count("Autumn supper");
    await openCopy(page, SUPPER);
    await time(page, "Start time").getByLabel("Date").fill(day(23));
    let lost = false;
    await page.route("**/rest/v1/rpc/event_add_and_tell", async (route) => {
      if (lost) return route.continue();
      lost = true;
      await route.fetch();
      await route.abort();
    });
    await save(page);
    await expect(page.getByText("Couldn't add the event. Try again.")).toBeVisible();
    const id = await saved(page);
    expect(count("Autumn supper")).toBe(held + 1);
    expect(itemsOf(id)).toEqual([`Chili 2 ${day(23)}`, `Napkins 1 ${day(23)}`]);
  });
});

test.describe("a member with Manage calendar, at 390", () => {
  test.use({ persona: "householdPrimary", viewport: PHONE });

  test("copies a date saved on its own to one date, without the co-host they take off", async ({ page }) => {
    const before = stored(WEEKLY);
    await openCopy(page, WEEKLY, at(10, "09:00"));
    await expect(page.getByLabel("Title")).toHaveValue("Trail walk, long way");
    await expect(page.getByLabel("Location", { exact: true })).toHaveValue("South gate");
    await expect(time(page, "Start time").getByLabel("Time")).toHaveValue("13:00");
    await expect(page.getByRole("combobox", { name: "Contact on the day" })).toContainText("No contact");
    await expect(page.getByRole("switch", { name: "Show me as a host" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Repeats" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Tell the group" })).not.toBeChecked();
    await expect(page.getByLabel("Repeat until")).toHaveValue("");
    await expect(needed(page).getByRole("listitem")).toHaveText(["Water3 needed", "Lunch1 needed"]);

    await page.getByRole("button", { name: `Remove ${isaac.name}` }).click();
    await page.getByRole("switch", { name: "Repeats" }).click();
    await time(page, "Start time").getByLabel("Date").fill(day(30));
    const id = await saved(page);
    expect(sql(`select coalesce(recurrence_frequency, 'once') || ' ' || (select count(*) from public.event_hosts where event_id = e.id) from public.events e where id = '${id}'`)).toBe("once 0");
    expect(itemsOf(id)).toEqual([`Water 3 ${day(30)}`, `Lunch 1 ${day(30)}`]);
    expect(stored(WEEKLY)).toBe(before);
  });

  test("keeps an every-date item on each date and any other on the first", async ({ page }) => {
    await openCopy(page, WEEKLY, at(10, "09:00"));
    await time(page, "Start time").getByLabel("Date").fill(day(40));
    await page.getByLabel("Repeat until").fill(`${day(80)}T23:00`);
    const id = await saved(page);
    expect(itemsOf(id)).toEqual(["Water 3 every", `Lunch 1 ${day(40)}`]);
    await expect(item(page, "Lunch")).toBeVisible();
    await page.goto(eventUrl(id, at(47, "13:00")));
    await expect(item(page, "Water")).toContainText("0 of 3");
    await expect(item(page, "Lunch")).toHaveCount(0);
  });

  test("puts only every-date items on the dates still to end when the first has ended, with no message", async ({ page }) => {
    await openCopy(page, WEEKLY, at(10, "09:00"));
    await time(page, "Start time").getByLabel("Date").fill(day(-8));
    await page.getByLabel("Repeat until").fill(`${day(80)}T23:00`);
    const id = await saved(page);
    await expect(page.getByText("Event added.")).toBeVisible();
    await expect(page.getByText(NOT_ALL_COPIED)).toHaveCount(0);
    expect(sql(`select string_agg(name, ',') from public.event_items where event_id = '${id}'`)).toBe("Water");
    await page.goto(eventUrl(id, at(6, "13:00")));
    await expect(item(page, "Water")).toContainText("0 of 3");
  });

  test("copies a cancelled event, which has no Edit event, to one that is on", async ({ page }) => {
    await page.goto(eventUrl(CANCELLED));
    await expect(copyLink(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit event" })).toHaveCount(0);
    await openCopy(page, CANCELLED);
    await time(page, "Start time").getByLabel("Date").fill(day(25));
    const id = await saved(page);
    await expect(page.getByRole("button", { name: "Edit event" })).toBeVisible();
    expect(sql(`select event_cancelled_at is null from public.events where id = '${id}'`)).toBe("t");
  });

  test("has no copy on a deleted first date, and has it on a later one", async ({ page }) => {
    await page.goto(eventUrl(GONE_FIRST));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(copyLink(page)).toHaveCount(0);
    await page.goto(eventUrl(GONE_FIRST, at(9, "07:00")));
    await expect(copyLink(page)).toBeVisible();
  });
});

test("deleting the first event leaves the copy's photo", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "leadsB");
  await page.goto(copyUrl(SUPPER));
  await time(page, "Start time").getByLabel("Date").fill(day(26));
  const id = await saved(page);
  await page.goto(`${eventUrl(SUPPER)}/edit`);
  await page.getByRole("button", { name: "Delete event" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete event" }).click();
  await page.waitForURL((url) => url.pathname === `/g/${GROUP_B}/calendar`);
  await expect.poll(() => files(SUPPER)).toEqual([]);
  expect(files(id)).toHaveLength(1);
  await page.goto(eventUrl(id));
  const photo = page.getByRole("img", { name: "A long table" });
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await context.close();
});
