import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, GROUP_C, PERSONAS } from "./fixtures/personas";

// Group B gets events Leo made, with no permission of his own, that Isaac
// co-hosts and is the contact for: one that asks for RSVPs today (Henry Going,
// Chloe Maybe, Zoe Can't go), one with a limit of 1 (Henry in, Chloe waiting),
// one that asks for none today, ones on other days, and cancelled ones. The
// church admin, who has no mobile number, is the contact of another. Group C
// gets one Amelia made and is the contact for, which the church admin is not in.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const id = (n: number) => `e5500000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ON = id(1);
const LIMITED = id(2);
const OFF = id(3);
const OFF_TOMORROW = id(4);
const ON_YESTERDAY = id(5);
const CANCELLED_ON = id(6);
const CANCELLED_OFF = id(7);
const NO_MOBILE = id(8);
const QUIET = id(9);
const WEEKLY = id(10);
const PLAIN = id(11);
const SWITCHED = id(12);
const IN_C = id(13);
const ALL = [ON, LIMITED, OFF, OFF_TOMORROW, ON_YESTERDAY, CANCELLED_ON, CANCELLED_OFF, NO_MOBILE, QUIET, WEEKLY, PLAIN, SWITCHED, IN_C];
const PARKING = "Lot B behind the hall";
const ENTRANCE = "Side door on Elm Street";
const ISAAC_MOBILE = "555-0118";
const AMELIA_MOBILE = "555-0124";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const { admin, householdPrimary, leadsB, leadsC, oneGroup, spouse, twoGroups } = PERSONAS;

const inList = ALL.map((e) => `'${e}'`).join(", ");
const CLEAR_SQL = `
  delete from public.events where id in (${inList}) or series_id in (${inList});
  update public.profiles set is_unlisted = false where email = '${oneGroup.email}';
`;
const profile = (email: string) => `(select id from public.profiles where email = '${email}')`;
/** One event in Group B, made by Leo, on a day counted from now. */
const event = (eventId: string, title: string, days: number, asks: boolean, extra = "") => `
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by, is_rsvp_enabled ${extra ? `, ${extra.split("=")[0]}` : ""})
    select '${eventId}', e.org_id, e.group_id, e.calendar_id, '${title}',
           now() + interval '${days} days' - interval '1 minute', now() + interval '${days} days' + interval '2 hours',
           ${profile(twoGroups.email)}, ${asks} ${extra ? `, ${extra.split("=")[1]}` : ""}
    from public.events e where e.id = '${SUNDAY_CLASS}';`;
const coHost = (eventId: string, email: string) => `
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select org_id, id, group_id, ${profile(email)} from public.events where id = '${eventId}';`;
const contact = (eventId: string, email: string) =>
  `update public.events set contact_profile_id = ${profile(email)} where id = '${eventId}';`;
const answer = (eventId: string, email: string, status: "yes" | "no" | "maybe") => `
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select e.org_id, e.id, ${profile(email)}, '${status}', (e.start_time at time zone o.timezone)::date
    from public.events e join public.organizations o on o.id = e.org_id where e.id = '${eventId}';`;
const hosted = (eventId: string) => `${coHost(eventId, oneGroup.email)} ${contact(eventId, oneGroup.email)}`;

const SETUP_SQL = `
  ${CLEAR_SQL}
  ${event(ON, "Garden lunch", 0, true, "location='Room 242'")} ${hosted(ON)}
  update public.events set parking = '${PARKING}', entrance = '${ENTRANCE}' where id = '${ON}';
  ${answer(ON, householdPrimary.email, "yes")} ${answer(ON, spouse.email, "maybe")} ${answer(ON, leadsB.email, "no")}
  ${event(LIMITED, "Canoe trip", 0, true, "spot_limit=1")} ${hosted(LIMITED)}
  ${answer(LIMITED, householdPrimary.email, "yes")} ${answer(LIMITED, spouse.email, "yes")}
  ${event(OFF, "Work morning", 0, false)} ${hosted(OFF)}
  update public.events set parking = '${PARKING}', entrance = '${ENTRANCE}' where id = '${OFF}';
  ${event(OFF_TOMORROW, "Later work morning", 1, false)} ${hosted(OFF_TOMORROW)}
  ${event(ON_YESTERDAY, "Earlier lunch", -2, true)} ${hosted(ON_YESTERDAY)} ${answer(ON_YESTERDAY, householdPrimary.email, "yes")}
  ${event(CANCELLED_ON, "Called-off lunch", 0, true)} ${hosted(CANCELLED_ON)} ${answer(CANCELLED_ON, householdPrimary.email, "yes")}
  ${event(CANCELLED_OFF, "Called-off work morning", 0, false)} ${hosted(CANCELLED_OFF)}
  update public.events set event_cancelled_at = start_time - interval '1 day' where id in ('${CANCELLED_ON}', '${CANCELLED_OFF}');
  ${event(NO_MOBILE, "Hall walk", 0, false)} ${coHost(NO_MOBILE, admin.email)} ${contact(NO_MOBILE, admin.email)}
  ${event(QUIET, "Quiet supper", 1, true, "show_maker_as_host=false")}
  ${event(PLAIN, "Plain supper", 1, true)}
  ${event(SWITCHED, "Switch supper", 1, true)} ${hosted(SWITCHED)}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by, recurrence_frequency, recurrence_end_mode, parking)
    select '${WEEKLY}', e.org_id, e.group_id, e.calendar_id, 'Porch study', now() + interval '3 days', now() + interval '3 days 1 hour',
           ${profile(twoGroups.email)}, 'weekly', 'never', 'Old lot'
    from public.events e where e.id = '${SUNDAY_CLASS}';
  insert into public.events (id, org_id, group_id, title, start_time, end_time, created_by, is_rsvp_enabled)
    select '${IN_C}', g.org_id, g.id, 'Group C walk', now() - interval '1 minute', now() + interval '2 hours', ${profile(leadsC.email)}, false
    from public.groups g where g.id = '${GROUP_C}';
  ${contact(IN_C, leadsC.email)}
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

const eventUrl = (eventId: string, group = GROUP_B) => `/g/${group}/calendar/${eventId}`;
const section = (page: Page) => page.getByRole("region", { name: "Getting there" });
const digits = (text: string | null) => (text ?? "").replace(/\D/g, "");

/** Opens an event's page and waits for its title. */
async function open(page: Page, eventId: string, title: string) {
  await page.goto(eventUrl(eventId));
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

/** The contact is named, with the number and both buttons. */
async function expectNumber(page: Page, name: string, mobile: string) {
  await expect(section(page).getByText("Contact on the day")).toBeVisible();
  await expect(section(page).getByText(name)).toBeVisible();
  const call = section(page).getByRole("link", { name: "Call" });
  const text = section(page).getByRole("link", { name: "Text" });
  expect(digits(await call.getAttribute("href"))).toContain(digits(mobile));
  expect(await call.getAttribute("href")).toMatch(/^tel:/);
  expect(digits(await text.getAttribute("href"))).toContain(digits(mobile));
  expect(await text.getAttribute("href")).toMatch(/^sms:/);
  expect(digits(await section(page).textContent())).toContain(digits(mobile));
}

/** The contact is named, and the page holds no number and neither button. */
async function expectNameOnly(page: Page, name: string, mobile: string) {
  await expect(section(page).getByText(name)).toBeVisible();
  await expect(section(page).getByRole("link", { name: "Call" })).toHaveCount(0);
  await expect(section(page).getByRole("link", { name: "Text" })).toHaveCount(0);
  expect(digits(await page.locator("main").textContent())).not.toContain(digits(mobile));
  expect(await page.locator('a[href^="tel:"], a[href^="sms:"]').count()).toBe(0);
}

for (const viewport of [PHONE, DESKTOP]) {
  test.describe(`a member who answered Going, at ${viewport.width}`, () => {
    test.use({ persona: "householdPrimary", viewport });

    test("reads the fields that have a value, and the contact's number on the day", async ({ page }) => {
      await open(page, ON, "Garden lunch");
      await expect(section(page).getByText("Parking")).toBeVisible();
      await expect(section(page).getByText(PARKING)).toBeVisible();
      await expect(section(page).getByText("Entrance")).toBeVisible();
      await expect(section(page).getByText(ENTRANCE)).toBeVisible();
      await expect(section(page).getByText("Accessibility")).toHaveCount(0);
      await expectNumber(page, oneGroup.name, ISAAC_MOBILE);
    });

    test("reads it with a spot on an event with a limit, and on one that asks for no RSVPs", async ({ page }) => {
      await open(page, LIMITED, "Canoe trip");
      await expectNumber(page, oneGroup.name, ISAAC_MOBILE);
      await open(page, OFF, "Work morning");
      await expectNumber(page, oneGroup.name, ISAAC_MOBILE);
    });

    test("reads the name only on any other day, with RSVPs on or off", async ({ page }) => {
      await open(page, ON_YESTERDAY, "Earlier lunch");
      await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
      await open(page, OFF_TOMORROW, "Later work morning");
      await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
    });

    test("reads the name only on the day of a cancelled event, with RSVPs on or off", async ({ page }) => {
      await open(page, CANCELLED_ON, "Called-off lunch");
      await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
      await open(page, CANCELLED_OFF, "Called-off work morning");
      await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
    });

    test("reads the name only of a contact with no mobile number, and no section on an event with nothing", async ({ page }) => {
      await open(page, NO_MOBILE, "Hall walk");
      await expect(section(page).getByText(admin.name)).toBeVisible();
      await expect(section(page).getByRole("link")).toHaveCount(0);
      await open(page, PLAIN, "Plain supper");
      await expect(page.getByRole("heading", { name: "Getting there" })).toHaveCount(0);
    });

    test("reads the name only while the contact is not listed in the directory", async ({ page }) => {
      sql(`update public.profiles set is_unlisted = true where email = '${oneGroup.email}'`);
      try {
        await open(page, ON, "Garden lunch");
        await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
        await open(page, OFF, "Work morning");
        await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
      } finally {
        sql(`update public.profiles set is_unlisted = false where email = '${oneGroup.email}'`);
      }
    });

    test("finds the section where the page puts it", async ({ page }) => {
      for (const [eventId, title] of [[ON, "Garden lunch"], [OFF, "Work morning"]] as const) {
        await open(page, eventId, title);
        const box = (await section(page).boundingBox())!;
        const parking = (await section(page).getByText("Parking", { exact: true }).boundingBox())!;
        const entrance = (await section(page).getByText("Entrance", { exact: true }).boundingBox())!;
        if (viewport.width === PHONE.width) {
          // One column: each field under the one before it.
          expect(entrance.y).toBeGreaterThan(parking.y);
          continue;
        }
        // A row of its own below the top area, as wide as the page's content, its fields side by side.
        const details = (await page.getByText("Date", { exact: true }).first().boundingBox())!;
        const calendar = (await page.getByRole("button", { name: /Add to calendar/i }).first().boundingBox())!;
        const grid = (await section(page).locator("xpath=../..").boundingBox())!;
        expect(box.y).toBeGreaterThan(details.y);
        expect(box.y).toBeGreaterThan(calendar.y + calendar.height);
        expect(Math.abs(box.width - grid.width)).toBeLessThan(2);
        expect(Math.abs(parking.y - entrance.y)).toBeLessThan(2);
        expect(entrance.x).toBeGreaterThan(parking.x);
      }
    });
  });
}

test.describe("on a phone, a member who can answer", () => {
  test.use({ persona: "householdPrimary", viewport: PHONE });

  test("finds the section directly above Are you going?", async ({ page }) => {
    await open(page, SWITCHED, "Switch supper");
    const question = page.getByRole("heading", { name: "Are you going?" });
    await expect(question).toBeVisible();
    const box = (await section(page).boundingBox())!;
    const asked = (await question.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(asked.y);
    // Nothing of the page stands between the two.
    const between = await page.evaluate(() => {
      const there = document.querySelector('section[aria-labelledby="getting-there"]')!.parentElement!;
      return there.nextElementSibling?.textContent?.includes("Are you going?") ?? false;
    });
    expect(between).toBe(true);
  });
});

test.describe("the spouse, who answered Maybe and waits for a spot elsewhere", () => {
  test.use({ persona: "spouse", viewport: PHONE });

  test("reads the number with Maybe, and the name only from the waiting list", async ({ page }) => {
    await open(page, ON, "Garden lunch");
    await expectNumber(page, oneGroup.name, ISAAC_MOBILE);
    await open(page, LIMITED, "Canoe trip");
    await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
  });
});

test.describe("the church admin, in Group B and not in Group C", () => {
  test.use({ persona: "admin" });

  test("reads the name only with no answer, the number where no RSVPs are asked, and no page outside their groups", async ({ page }) => {
    await open(page, ON, "Garden lunch");
    await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
    await open(page, OFF, "Work morning");
    await expectNumber(page, oneGroup.name, ISAAC_MOBILE);
    expect((await page.goto(eventUrl(IN_C, GROUP_C)))?.status()).toBe(404);
    expect(digits(await page.locator("body").textContent())).not.toContain(digits(AMELIA_MOBILE));
  });
});

test.describe("a member of Group C", () => {
  test.use({ persona: "twoGroups" });

  test("reads that event's contact number on the day", async ({ page }) => {
    await page.goto(eventUrl(IN_C, GROUP_C));
    await expectNumber(page, leadsC.name, AMELIA_MOBILE);
  });
});

test.describe("the leader of Group B, who answered Can't go", () => {
  test.use({ persona: "leadsB" });

  const edit = async (page: Page, eventId: string, query = "") => {
    await page.goto(`${eventUrl(eventId)}/edit${query}`);
    await expect(page.getByRole("heading", { name: "Edit event" })).toBeVisible();
  };
  const save = async (page: Page, eventId: string) => {
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL((url) => url.pathname.endsWith(eventId) || url.pathname.endsWith("/calendar"));
  };
  const choose = async (page: Page, name: string) => {
    await page.getByRole("combobox", { name: "Contact on the day" }).click();
    await page.getByRole("option", { name }).click();
  };

  test("reads the name only, as any reader with that answer does", async ({ page }) => {
    await open(page, ON, "Garden lunch");
    await expectNameOnly(page, oneGroup.name, ISAAC_MOBILE);
  });

  test("fills in Parking and Entrance after Location, and clears one", async ({ page }) => {
    await edit(page, PLAIN);
    const order = await page.evaluate(() =>
      [...document.querySelectorAll("form label")].map((label) => label.textContent?.replace(/\*/g, "").trim()),
    );
    expect(order.slice(order.indexOf("Location"), order.indexOf("Location") + 5)).toEqual([
      "Location", "Parking", "Entrance", "Accessibility", "Contact on the day",
    ]);
    await expect(page.getByText("These are saved for every date.")).toHaveCount(0);
    await page.getByLabel("Parking").fill(PARKING);
    await page.getByLabel("Entrance").fill(ENTRANCE);
    await save(page, PLAIN);
    await expect(section(page).getByText(PARKING)).toBeVisible();
    await expect(section(page).getByText(ENTRANCE)).toBeVisible();
    await expect(section(page).getByText("Contact on the day")).toHaveCount(0);

    await edit(page, PLAIN);
    await page.getByLabel("Entrance").fill("");
    await save(page, PLAIN);
    await expect(section(page).getByText(PARKING)).toBeVisible();
    await expect(section(page).getByText("Entrance")).toHaveCount(0);
  });

  test("chooses the maker who does not show as a host, then No contact", async ({ page }) => {
    await open(page, QUIET, "Quiet supper");
    await expect(page.getByRole("heading", { name: "Hosted by" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Getting there" })).toHaveCount(0);

    await edit(page, QUIET);
    await page.getByRole("combobox", { name: "Contact on the day" }).click();
    await expect(page.getByRole("option").first()).toHaveText("No contact");
    // The hosts and nobody else: a member who hosts nothing is not offered.
    await expect(page.getByRole("option", { name: twoGroups.name })).toBeVisible();
    await expect(page.getByRole("option", { name: leadsB.name })).toBeVisible();
    await expect(page.getByRole("option", { name: householdPrimary.name })).toHaveCount(0);
    await page.getByRole("option", { name: twoGroups.name }).click();
    await save(page, QUIET);
    await expect(section(page).getByText(twoGroups.name)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Hosted by" })).toHaveCount(0);

    await edit(page, QUIET);
    await choose(page, "No contact");
    await save(page, QUIET);
    await expect(page.getByRole("heading", { name: "Quiet supper", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Getting there" })).toHaveCount(0);
  });

  test("turns Ask for RSVPs off and the event keeps its contact, until that co-host is removed", async ({ page }) => {
    await edit(page, SWITCHED);
    await expect(page.getByRole("combobox", { name: "Contact on the day" })).toContainText(oneGroup.name);
    await page.getByRole("switch", { name: "Ask for RSVPs" }).click();
    // Still offered with the switch off.
    await expect(page.getByRole("combobox", { name: "Contact on the day" })).toContainText(oneGroup.name);
    await save(page, SWITCHED);
    await expect(section(page).getByText(oneGroup.name)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Are you going?" })).toHaveCount(0);

    await edit(page, SWITCHED);
    await page.getByRole("button", { name: `Remove ${oneGroup.name}` }).click();
    await expect(page.getByRole("button", { name: `Remove ${oneGroup.name}` })).toHaveCount(0);
    await open(page, SWITCHED, "Switch supper");
    await expect(page.getByRole("heading", { name: "Getting there" })).toHaveCount(0);
  });

  test("changes Parking with This date only, and every date shows it", async ({ page, browser, baseURL }) => {
    const date = (weeks: number) =>
      sql(`select to_char((((e.start_time at time zone o.timezone) + interval '${weeks * 7} days') at time zone o.timezone) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
           from public.events e join public.organizations o on o.id = e.org_id where e.id = '${WEEKLY}'`);
    await edit(page, WEEKLY, `?occurrence=${encodeURIComponent(date(1))}`);
    await expect(page.getByText("These are saved for every date.")).toBeVisible();
    await page.getByRole("combobox", { name: "Save changes for" }).click();
    await page.getByRole("option", { name: "This date only" }).click();
    await expect(page.getByText("These are saved for every date.")).toBeVisible();
    await page.getByLabel("Parking").fill("New lot by the porch");
    await save(page, WEEKLY);

    const member = await openAs(browser, baseURL!, "householdPrimary");
    try {
      for (const weeks of [0, 2]) {
        await member.page.goto(`${eventUrl(WEEKLY)}?occurrence=${encodeURIComponent(date(weeks))}`);
        await expect(section(member.page).getByText("New lot by the porch")).toBeVisible();
        await expect(section(member.page).getByText("Old lot")).toHaveCount(0);
      }
    } finally {
      await member.context.close();
    }
  });
});
