import { execFileSync } from "node:child_process";
import type { Locator, Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// A reply is for one date: each date of the seeded weekly Sunday Class (Group
// B) shows its own reply, and Who's coming lists that date's replies only.
// The seed holds no reply on Sunday Class; the hooks clear any left from a
// run and add two Group B events that have ended, each with Zoe's Yes on its
// first date. Every page is read at phone width, where the calendar opens in
// List, and the household's answers at desktop width too.
//
// Henry and Chloe are a household, and the last block answers the third and
// fourth dates for both of them. Nell Mockingham, a member without an account
// in their household, is added for it and starts outside Group B.
//
// Head counts are asked for on their own upcoming event, Harvest picnic, which
// is on the calendar only while its block runs. Nell is the household's kid there.
//
// Then the household answers every date of Sunday Class at once, and one test
// keeps who's coming from the group; the hooks put both back.
//
// The last block sets Canoe trip up again for each test, with a spot limit and
// the answers that fill it.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const PAST_ONCE = "e2180000-0000-0000-0000-000000000001";
const PAST_SERIES = "e2180000-0000-0000-0000-000000000002";
const PICNIC = "e2380000-0000-0000-0000-000000000001";
const CANOE = "e2190000-0000-0000-0000-000000000001";
const CALENDAR = `/g/${GROUP_B}/calendar`;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const NELL_ID = "e2370000-0000-0000-0000-000000000001";
const NELL = "Nell Mockingham";
const { oneGroup, leadsB, householdPrimary: henry, spouse: chloe } = PERSONAS;

const CLEAR_SQL = `
  delete from public.events where id in ('${PAST_ONCE}', '${PAST_SERIES}', '${PICNIC}', '${CANOE}');
  update public.events set show_attendee_list = true where id = '${SUNDAY_CLASS}';
  delete from public.event_series_answers where event_id = '${SUNDAY_CLASS}';
  delete from public.rsvps where event_id = '${SUNDAY_CLASS}'
    and user_id in (select id from public.profiles
      where email in ('${oneGroup.email}', '${leadsB.email}', '${henry.email}', '${chloe.email}'));
  delete from public.member_without_account_adds where id = '${NELL_ID}';
  delete from auth.users where id = '${NELL_ID}';
`;

const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time)
    select '${PAST_ONCE}', org_id, group_id, calendar_id, 'Fall supper', now() - interval '1 day 2 hours', now() - interval '1 day'
    from public.events where id = '${SUNDAY_CLASS}';
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time,
                             recurrence_frequency, recurrence_end_mode, recurrence_until)
    select '${PAST_SERIES}', org_id, group_id, calendar_id, 'Weeknight study',
           now() - interval '21 days 2 hours', now() - interval '21 days 1 hour',
           'weekly', 'until', now() - interval '1 day'
    from public.events where id = '${SUNDAY_CLASS}';
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select p.org_id, e.id, p.id, 'yes', (e.start_time at time zone o.timezone)::date
    from public.profiles p
    join public.events e on e.org_id = p.org_id
    join public.organizations o on o.id = e.org_id
    where p.email = '${leadsB.email}' and e.id in ('${PAST_ONCE}', '${PAST_SERIES}');
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    select '${NELL_ID}', g.org_id, g.id, 'Nell', 'Mockingham', p.id
    from public.groups g
    join public.profiles p on p.org_id = g.org_id and p.email = '${leadsB.email}'
    where g.id = '${GROUP_B}';
  insert into auth.users (id, email) values ('${NELL_ID}', 'no-login-${NELL_ID}@no-login.invalid');
  delete from public.group_members where profile_id = '${NELL_ID}';
  update public.profiles set family_id = (select family_id from public.profiles where email = '${henry.email}')
    where id = '${NELL_ID}';
`;

const NELL_JOINS_SQL = `
  insert into public.group_members (org_id, group_id, profile_id, role)
    select g.org_id, g.id, '${NELL_ID}', 'member' from public.groups g where g.id = '${GROUP_B}';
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

const replyGroups = (page: Page) => page.getByRole("group", { name: "Your reply" });
const chosen = (page: Page, index: number) =>
  replyGroups(page).nth(index).locator('button[aria-pressed="true"]');
/** Picks a reply and waits for the save, which the control shows before it lands. */
async function answer(page: Page, group: Locator, reply: string) {
  const saved = page.waitForResponse((r) => r.url().includes("/rpc/rsvp_set"));
  await group.getByRole("button", { name: reply }).click();
  expect((await saved).ok()).toBe(true);
}
/** Opens the folded answer, where a reply waits for Save. */
const changeAnswer = (page: Page) => page.getByRole("button", { name: "Change answer" }).click();
async function saveChanged(page: Page, reply: string) {
  const saved = page.waitForResponse((r) => r.url().includes("/rpc/rsvp_answer_set"));
  await page.getByRole("group", { name: "Your reply" }).getByRole("button", { name: reply }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Change answer" })).toBeVisible();
}
const dateLinks = (page: Page) => page.getByRole("link", { name: "Sunday Class", exact: true });

/** The names under Who's coming, or none when nobody has said they are. */
async function whosComing(page: Page): Promise<string[]> {
  const heading = page.getByRole("heading", { name: "Who's coming" });
  if ((await heading.count()) === 0) return [];
  // A host also gets Can't go and No reply yet; only the first two lists are who's coming.
  if ((await page.getByRole("heading", { name: /^No reply yet/ }).count()) > 0) {
    return page.getByRole("list", { name: /^(Going|Maybe) \d+$/ }).locator("li > span:first-of-type").allTextContents();
  }
  const strip = page.locator("div").filter({ has: heading }).filter({ has: page.getByRole("listitem") }).last();
  // Each row is the person's initials, hidden from assistive tech, then their name.
  return strip.locator("li > span:first-of-type").allTextContents();
}

/** Two neighboring Sunday Class dates' pages, from the list, which opens at phone width. */
async function twoDates(page: Page, from: number): Promise<[string, string]> {
  await page.goto(CALENDAR);
  const first = await dateLinks(page).nth(from).getAttribute("href");
  const second = await dateLinks(page).nth(from + 1).getAttribute("href");
  if (!first || !second) throw new Error("Sunday Class has too few upcoming dates");
  return [first, second];
}
const firstTwoDates = (page: Page) => twoDates(page, 0);

test.describe("a member of Group B on the calendar list", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("answers one date, and the next date stays unanswered", async ({ page }) => {
    await page.goto(CALENDAR);
    await expect(replyGroups(page)).toHaveCount(10);
    await answer(page, replyGroups(page).nth(0), "Going");
    await expect(chosen(page, 0)).toHaveText("Going");

    await page.reload();
    await expect(chosen(page, 0)).toHaveText("Going");
    await expect(chosen(page, 1)).toHaveCount(0);
  });

  test("sees ten dates and reaches later months with Show more dates", async ({ page }) => {
    await page.goto(CALENDAR);
    await expect(dateLinks(page)).toHaveCount(10);
    await page.getByRole("button", { name: "Show more dates" }).click();
    await expect(dateLinks(page)).toHaveCount(20);
    const days = await page.getByText(/^Sunday, [A-Z][a-z]+ \d{1,2}, \d{4}$/).allTextContents();
    const months = new Set(days.map((d) => d.split(" ")[1]));
    expect(days).toHaveLength(20);
    expect(months.size).toBeGreaterThanOrEqual(4);
  });
});

test.describe("the leader of Group B on a date's page", () => {
  test.use({ persona: "leadsB", viewport: PHONE });

  test("answers the second date, and each date lists only its own people", async ({ page }) => {
    const [first, second] = await firstTwoDates(page);
    await page.goto(second);
    await answer(page, page.getByRole("group", { name: "Your reply" }), "Going");
    await expect(page.getByRole("button", { name: "Change answer" })).toBeVisible();
    await expect(page.getByTestId("household-summary").locator("p")).toHaveText(["Going: You"]);

    await page.reload();
    expect(await whosComing(page)).toEqual([leadsB.name]);
    await page.goto(first);
    expect(await whosComing(page)).toEqual([oneGroup.name]);
  });

  test("sees who came to a past event, with no reply buttons", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/calendar/${PAST_ONCE}`);
    await expect(page.getByRole("heading", { name: "Fall supper" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Your reply" })).toHaveCount(0);
    expect(await whosComing(page)).toEqual([leadsB.name]);
  });

  test("sees who came to a past date of a repeating event, with no reply buttons", async ({ page }) => {
    const start = sql(
      `select to_char(start_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from public.events where id = '${PAST_SERIES}'`,
    );
    await page.goto(`/g/${GROUP_B}/calendar/${PAST_SERIES}?occurrence=${encodeURIComponent(start)}`);
    await expect(page.getByRole("heading", { name: "Weeknight study" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Your reply" })).toHaveCount(0);
    expect(await whosComing(page)).toEqual([leadsB.name]);
  });
});

test.describe("a member choosing their reply again", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("clears it for that date only", async ({ page }) => {
    const [first, second] = await firstTwoDates(page);
    await page.goto(first);
    await changeAnswer(page);
    const reply = page.getByRole("group", { name: "Your reply" });
    const going = reply.getByRole("button", { name: "Going" });
    await expect(going).toHaveAttribute("aria-pressed", "true");
    await answer(page, reply, "Going");
    await expect(going).toHaveAttribute("aria-pressed", "false");

    await page.reload();
    expect(await whosComing(page)).toEqual([]);
    await page.goto(second);
    expect(await whosComing(page)).toEqual([leadsB.name]);
  });
});

test.describe("a member answering two dates on the calendar list", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("one person answering two dates keeps both", async ({ page }) => {
    await page.goto(CALENDAR);
    await answer(page, replyGroups(page).nth(0), "Going");
    await expect(chosen(page, 0)).toHaveText("Going");
    await answer(page, replyGroups(page).nth(1), "Can't go");
    await expect(chosen(page, 1)).toHaveText("Can't go");
    await expect(chosen(page, 0)).toHaveText("Going");

    await page.reload();
    await expect(chosen(page, 0)).toHaveText("Going");
    await expect(chosen(page, 1)).toHaveText("Can't go");

    const [first, second] = await firstTwoDates(page);
    await page.goto(first);
    expect(await whosComing(page)).toEqual([oneGroup.name]);
    await page.goto(second);
    expect(await whosComing(page)).toEqual([leadsB.name]);
  });
});

const reply = (page: Page) => page.getByRole("group", { name: "Your reply" });
const pressed = (page: Page) => reply(page).locator('button[aria-pressed="true"]');
const chooser = (page: Page) => page.getByRole("group", { name: "Who is this reply for?" });
const person = (page: Page, name: string) => chooser(page).getByRole("checkbox", { name, exact: true });
const summary = (page: Page) => page.getByTestId("household-summary").locator("p");

test.describe("a member answering for their household", () => {
  test.use({ persona: "householdPrimary", viewport: PHONE });

  for (const viewport of [PHONE, DESKTOP]) {
    test.describe(`at ${viewport.width}`, () => {
      let third: string;
      let fourth: string;

      test.beforeEach(async ({ page }) => {
        sql(`delete from public.rsvps where event_id = '${SUNDAY_CLASS}'
          and user_id in (select id from public.profiles where email in ('${henry.email}', '${chloe.email}'))`);
        await page.setViewportSize(PHONE);
        [third, fourth] = await twoDates(page, 2);
        await page.setViewportSize(viewport);
      });

      /** Stores answers to the third date without going through the page. */
      const seedAnswers = (answers: { email: string; status: string }[]) => {
        const start = new Date(new URL(third, "http://localhost").searchParams.get("occurrence") ?? "").toISOString();
        for (const { email, status } of answers) {
          sql(`insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
            select p.org_id, '${SUNDAY_CLASS}', p.id, '${status}', ('${start}'::timestamptz at time zone o.timezone)::date
            from public.profiles p join public.organizations o on o.id = p.org_id
            where p.email = '${email}'`);
        }
      };

      test("answers once for both, on that date only", async ({ page }) => {
        await page.goto(third);
        await expect(chooser(page).getByRole("checkbox")).toHaveText(["You", chloe.name]);
        await expect(person(page, "You")).toBeChecked();
        await expect(person(page, chloe.name)).not.toBeChecked();
        await person(page, chloe.name).click();
        await answer(page, reply(page), "Going");
        await expect(summary(page)).toHaveText(["Going: You and Chloe"]);
        await expect(page.getByText("2 going", { exact: true })).toBeVisible();
        expect((await whosComing(page)).sort()).toEqual([chloe.name, henry.name]);

        await page.goto(fourth);
        await expect(person(page, "You")).toBeVisible();
        await expect(summary(page)).toHaveCount(0);
        expect(await whosComing(page)).toEqual([]);
      });

      test("unchooses themselves and answers for the spouse alone", async ({ page }) => {
        await page.goto(third);
        await person(page, "You").click();
        // Under the date's answers, and under the ones for every date.
        await expect(page.getByText("Choose who this reply is for.")).toHaveCount(2);
        for (const name of ["Going", "Maybe", "Can't go"]) {
          await expect(reply(page).getByRole("button", { name })).toBeDisabled();
        }
        await person(page, chloe.name).click();
        await answer(page, reply(page), "Going");
        await expect(page.getByText("1 going", { exact: true })).toBeVisible();
        expect(await whosComing(page)).toEqual([chloe.name]);
        await expect(summary(page)).toHaveText(["Going: Chloe"]);
      });

      test("sees a spouse's Can't go before any tap, and no answer as chosen while theirs differ", async ({ page }) => {
        seedAnswers([{ email: henry.email, status: "yes" }, { email: chloe.email, status: "no" }]);
        await page.goto(third);
        await expect(summary(page)).toHaveText(["Going: You", "Can't go: Chloe"]);
        await changeAnswer(page);
        await expect(pressed(page)).toHaveText("Going");
        await person(page, chloe.name).click();
        await expect(pressed(page)).toHaveCount(0);
        await saveChanged(page, "Maybe");
        await expect(summary(page)).toHaveText(["Maybe: You and Chloe"]);
        await expect(page.getByText("2 maybe", { exact: true })).toBeVisible();
        expect((await whosComing(page)).sort()).toEqual([chloe.name, henry.name]);
      });

      test("clears the answer both hold with one tap", async ({ page }) => {
        seedAnswers([{ email: henry.email, status: "yes" }, { email: chloe.email, status: "yes" }]);
        await page.goto(third);
        await expect(page.getByText("2 going", { exact: true })).toBeVisible();
        await changeAnswer(page);
        await person(page, chloe.name).click();
        await expect(pressed(page)).toHaveText("Going");
        await answer(page, reply(page), "Going");
        await expect(pressed(page)).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "Who's coming" })).toHaveCount(0);
        await expect(summary(page)).toHaveCount(0);
      });
    });
  }

  test("sees the answer the spouse changed", async ({ page, browser, baseURL }) => {
    const [third] = await twoDates(page, 2);
    await page.goto(third);
    await person(page, chloe.name).click();
    await answer(page, reply(page), "Going");

    const spouse = await openAs(browser, baseURL!, "spouse");
    try {
      await spouse.page.goto(third);
      await expect(summary(spouse.page)).toHaveText(["Going: You and Henry"]);
      await changeAnswer(spouse.page);
      await saveChanged(spouse.page, "Can't go");
      await expect(summary(spouse.page)).toHaveText(["Going: Henry", "Can't go: You"]);
    } finally {
      await spouse.context.close();
    }

    await page.reload();
    await expect(summary(page)).toHaveText(["Going: You", "Can't go: Chloe"]);
    expect(await whosComing(page)).toEqual([henry.name]);
  });

  test("answers for themselves alone in the list", async ({ page }) => {
    await page.goto(CALENDAR);
    await answer(page, replyGroups(page).nth(3), "Going");
    await expect(chooser(page)).toHaveCount(0);
    const [, fourth] = await twoDates(page, 2);
    await page.goto(fourth);
    await expect(summary(page)).toHaveText(["Going: You"]);
    expect(await whosComing(page)).toEqual([henry.name]);
  });

  test("can answer for a member without an account once they are in the group", async ({ page }) => {
    const [third] = await twoDates(page, 2);
    await page.goto(third);
    await changeAnswer(page);
    await expect(person(page, chloe.name)).toBeVisible();
    await expect(person(page, NELL)).toHaveCount(0);

    sql(NELL_JOINS_SQL);
    await page.reload();
    await changeAnswer(page);
    await person(page, "You").click();
    await person(page, NELL).click();
    await saveChanged(page, "Going");
    await expect(summary(page)).toHaveText(["Going: You and Nell", "Can't go: Chloe"]);
    await expect(page.getByText("2 going", { exact: true })).toBeVisible();
    expect(await whosComing(page)).toContain(NELL);
  });
});

test.describe("a household answering every date of a repeating event", () => {
  const FROM = "From your answer for every date";
  const GOING = "Going to every date";
  const CANT_GO = "Can't go to every date";
  const everyDate = (page: Page) => page.getByRole("group", { name: "Every date" });
  const choice = (page: Page, name: string) => everyDate(page).getByRole("button", { name });
  const everySummary = (page: Page) => page.getByTestId("every-date-summary").locator("p");
  /** Every-date answers go first: an answer deleted while one stands comes back from it. */
  const clear = () =>
    sql(`delete from public.event_series_answers where event_id = '${SUNDAY_CLASS}';
      delete from public.rsvps where event_id = '${SUNDAY_CLASS}'`);
  const letGroupSee = (on: boolean) => sql(`update public.events set show_attendee_list = ${on} where id = '${SUNDAY_CLASS}'`);
  const datesFrom = async (page: Page, viewport: typeof PHONE) => {
    await page.setViewportSize(PHONE);
    const dates = await twoDates(page, 2);
    await page.setViewportSize(viewport);
    return dates;
  };

  test.beforeEach(clear);
  test.afterAll(() => {
    clear();
    letGroupSee(true);
  });

  for (const viewport of [PHONE, DESKTOP]) {
    test.describe(`at ${viewport.width}`, () => {
      test.use({ persona: "householdPrimary", viewport });

      test("puts everyone chosen on each date, and one changed date changes alone", async ({ page }) => {
        const [third, fourth] = await datesFrom(page, viewport);
        await page.goto(third);
        await person(page, chloe.name).click();
        await answer(page, everyDate(page), GOING);
        await expect(everySummary(page)).toHaveText([`${GOING}: You and Chloe`]);
        for (const date of [third, fourth]) {
          await page.goto(date);
          await expect(page.getByText("2 going", { exact: true })).toBeVisible();
          expect((await whosComing(page)).sort()).toEqual([chloe.name, henry.name]);
          await expect(page.getByText(FROM, { exact: true })).toBeVisible();
        }

        await changeAnswer(page);
        await saveChanged(page, "Can't go");
        await expect(summary(page)).toHaveText(["Going: Chloe", "Can't go: You"]);
        await expect(page.getByText(FROM, { exact: true })).toHaveCount(0);
        await page.goto(third);
        expect((await whosComing(page)).sort()).toEqual([chloe.name, henry.name]);
        await page.goto(fourth);
        await changeAnswer(page);
        await answer(page, reply(page), "Can't go");
        await expect(page.getByText(FROM, { exact: true })).toBeVisible();
        expect((await whosComing(page)).sort()).toEqual([chloe.name, henry.name]);
      });

      test("clears it for the member alone, and the spouse stays on every date", async ({ page }) => {
        const [third, fourth] = await datesFrom(page, viewport);
        await page.goto(third);
        await person(page, chloe.name).click();
        await answer(page, everyDate(page), GOING);
        await page.goto(third);
        await expect(choice(page, GOING)).toHaveAttribute("aria-pressed", "true");
        await answer(page, everyDate(page), GOING);
        await expect(everySummary(page)).toHaveText([`${GOING}: Chloe`]);
        await page.goto(fourth);
        expect(await whosComing(page)).toEqual([chloe.name]);
        await expect(choice(page, GOING)).toHaveAttribute("aria-pressed", "false");
      });
    });
  }

  test.describe("in the list", () => {
    test.use({ persona: "householdPrimary", viewport: PHONE });

    test("answers for the member alone, on every date listed", async ({ page }) => {
      await page.goto(CALENDAR);
      await answer(page, everyDate(page).nth(1), CANT_GO);
      await page.reload();
      for (const date of [0, 1, 2]) {
        await expect(chosen(page, date)).toHaveText("Can't go");
        await expect(everySummary(page).nth(date)).toHaveText(`${CANT_GO}: You`);
      }
    });
  });

  test.describe("another member", () => {
    test.use({ persona: "oneGroup", viewport: PHONE });

    test("reads the household's Going while the group can see who's coming, and never their Can't go", async ({ page, browser, baseURL }) => {
      const answersAs = async (persona: "householdPrimary" | "spouse", name: string) => {
        const other = await openAs(browser, baseURL!, persona);
        try {
          const [third] = await twoDates(other.page, 2);
          await other.page.goto(third);
          await answer(other.page, everyDate(other.page), name);
          return third;
        } finally {
          await other.context.close();
        }
      };
      const third = await answersAs("householdPrimary", GOING);
      await answersAs("spouse", CANT_GO);

      await page.goto(CALENDAR);
      const session = page.waitForRequest((r) => r.url().includes("/rpc/rsvp_set_every_date"));
      await answer(page, everyDate(page).nth(0), GOING);
      const request = await session;
      const api = new URL(request.url()).origin;
      const headers = { apikey: request.headers().apikey, authorization: request.headers().authorization };
      const held = async () => {
        const rows = await page.request.get(`${api}/rest/v1/event_series_answers?select=status,profiles(first_name)&event_id=eq.${SUNDAY_CLASS}`, { headers });
        expect(rows.ok()).toBe(true);
        return ((await rows.json()) as { status: string; profiles: { first_name: string } }[]).map((r) => `${r.profiles.first_name} ${r.status}`).sort();
      };
      expect(await held()).toEqual(["Henry yes", "Isaac yes"]);
      await page.goto(third);
      await expect(everySummary(page)).toHaveText([`${GOING}: You`]);
      expect((await whosComing(page)).sort()).toEqual([henry.name, oneGroup.name]);

      letGroupSee(false);
      expect(await held()).toEqual(["Isaac yes"]);
      await page.reload();
      await expect(page.getByText("2 going", { exact: true })).toBeVisible();
      await expect(page.getByText(henry.name)).toHaveCount(0);

      const primary = await openAs(browser, baseURL!, "householdPrimary");
      try {
        await primary.page.goto(third);
        await expect(everySummary(primary.page)).toHaveText([`${GOING}: You`, `${CANT_GO}: Chloe`]);
      } finally {
        await primary.context.close();
      }
    });
  });
});

const PICNIC_SQL = `
  delete from public.events where id = '${PICNIC}';
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time,
                             ask_head_counts, allow_others, others_limit, ask_childcare)
    select '${PICNIC}', org_id, group_id, calendar_id, 'Harvest picnic', now() + interval '2 days', now() + interval '2 days 2 hours',
           true, true, 2, true
    from public.events where id = '${SUNDAY_CLASS}';
  update public.profiles set relationship = 'child' where id = '${NELL_ID}';
`;

test.describe("an event that asks for others coming and childcare", () => {
  const picnicPage = `/g/${GROUP_B}/calendar/${PICNIC}`;
  const headCount = (page: Page) => page.getByTestId("head-count");
  const entries = (page: Page) => page.getByTestId("household-entry");
  const others = (page: Page) => page.getByRole("group", { name: "Others coming" });
  const number = (page: Page, label: string) => page.getByRole("group", { name: label, exact: true }).getByRole("status");
  const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
  const storedReplies = () => sql(`select count(*) from public.rsvps where event_id = '${PICNIC}'`);

  async function save(page: Page) {
    const saved = page.waitForResponse((r) => r.url().includes("/rpc/rsvp_answer_set"));
    await press(page, "Save");
    expect((await saved).ok()).toBe(true);
    await expect(page.getByRole("button", { name: "Change answer" })).toBeVisible();
  }

  test.beforeAll(() => {
    sql(`${PICNIC_SQL}
      delete from public.group_members where profile_id = '${NELL_ID}';
      ${NELL_JOINS_SQL}`);
  });
  test.afterAll(() => {
    sql(`delete from public.events where id = '${PICNIC}'`);
  });

  for (const viewport of [PHONE, DESKTOP]) {
    test.describe(`at ${viewport.width}`, () => {
      test.use({ viewport });

      test.describe("the household's primary", () => {
        test.use({ persona: "householdPrimary" });

        test("saves an answer and its counts only with Save, and sees them on the folded answer", async ({ page }) => {
          sql(PICNIC_SQL);
          await page.goto(picnicPage);
          await person(page, chloe.name).click();
          await person(page, NELL).click();
          await expect(others(page)).toHaveCount(0);
          await reply(page).getByRole("button", { name: "Going" }).click();
          await expect(others(page)).toBeVisible();

          await press(page, "Increase Adults");
          await press(page, "Increase Adults");
          // At the limit the button is marked unavailable but still answers a press.
          await page.getByRole("button", { name: "Increase Adults" }).click({ force: true });
          await expect(page.getByText("You can bring up to 2 others.")).toBeVisible();
          await expect(number(page, "Adults")).toHaveText("2");
          await press(page, "Decrease Adults");
          await press(page, "Yes");
          await press(page, "Increase How many kids?");
          await expect(page.getByText("Enter no more kids than are coming.")).toBeVisible();
          await press(page, "Save");
          expect(storedReplies()).toBe("0");

          await press(page, "Decrease How many kids?");
          await save(page);
          await expect(summary(page)).toHaveText(["Going: You, Chloe and Nell", "Others coming: 1 adult", "Childcare: 1 kid"]);
          await expect(headCount(page)).toContainText("3 adults · 1 kid");
          await expect(headCount(page)).toContainText("Includes 1 other coming");
          await expect(headCount(page)).not.toContainText("childcare");
          await expect(entries(page)).toHaveCount(0);

          await press(page, "Change answer");
          await expect(number(page, "Adults")).toHaveText("1");
          await expect(number(page, "How many kids?")).toHaveText("1");
        });
      });

      test.describe("the spouse", () => {
        test.use({ persona: "spouse" });

        test("sees the household's counts and changes them for both", async ({ page, browser, baseURL }) => {
          await page.goto(picnicPage);
          await press(page, "Change answer");
          await expect(number(page, "Adults")).toHaveText("1");
          await press(page, "Increase Kids");
          await save(page);
          await expect(headCount(page)).toContainText("3 adults · 2 kids");

          const primary = await openAs(browser, baseURL!, "householdPrimary");
          try {
            await primary.page.goto(picnicPage);
            await expect(summary(primary.page)).toContainText(["Others coming: 1 adult, 1 kid"]);
          } finally {
            await primary.context.close();
          }
        });
      });

      test.describe("the group's leader", () => {
        test.use({ persona: "leadsB" });

        test("sees the household as one entry with its counts, and the childcare total", async ({ page }) => {
          await page.goto(picnicPage);
          await expect(entries(page)).toHaveCount(1);
          for (const name of [henry.name, chloe.name, NELL]) await expect(entries(page)).toContainText(name);
          await expect(entries(page)).toContainText("Others coming: 1 adult, 1 kid · Childcare: 1 kid");
          await expect(headCount(page)).toContainText("1 kid needs childcare");
        });
      });

      test.describe("another member", () => {
        test.use({ persona: "oneGroup" });

        test("sees the totals and nobody else's counts, on the page or through the API", async ({ page }) => {
          const session = page.waitForRequest((r) => r.url().includes("/rpc/rsvp_set"));
          await page.setViewportSize(PHONE);
          await page.goto(CALENDAR);
          // The innermost block holding both is the picnic's own row, whichever event is listed first.
          const row = page
            .locator("div")
            .filter({ has: page.getByRole("link", { name: "Harvest picnic", exact: true }) })
            .filter({ has: page.getByRole("group", { name: "Your reply" }) })
            .last();
          await answer(page, row.getByRole("group", { name: "Your reply" }), "Going");
          const request = await session;
          await page.setViewportSize(viewport);

          await page.goto(picnicPage);
          await expect(headCount(page)).toContainText("Includes 2 others coming");
          await expect(page.getByText(/need(s)? childcare$/)).toHaveCount(0);
          await expect(entries(page)).toHaveCount(0);

          const api = new URL(request.url()).origin;
          const headers = { apikey: request.headers().apikey, authorization: request.headers().authorization };
          const rows = await page.request.get(`${api}/rest/v1/event_answer_counts?select=*&event_id=eq.${PICNIC}`, { headers });
          expect(rows.ok()).toBe(true);
          expect(await rows.json()).toEqual([]);
          const date = sql(`select occurrence_date from public.event_answer_counts where event_id = '${PICNIC}'`);
          const totals = await page.request.post(`${api}/rest/v1/rpc/event_head_count_totals`, {
            headers,
            data: { _event_id: PICNIC, _occurrence_date: date },
          });
          expect(await totals.json()).toEqual([expect.objectContaining({ others: 2, childcare_kids: null })]);
        });

        test("made a co-host of the event sees each household's counts and the childcare total", async ({ page }) => {
          await page.goto(picnicPage);
          await expect(headCount(page)).toBeVisible();
          await expect(entries(page)).toHaveCount(0);
          const isaac = `(select id from public.profiles where email = '${oneGroup.email}')`;
          sql(`insert into public.event_hosts (org_id, event_id, group_id, profile_id)
            select org_id, id, group_id, ${isaac} from public.events where id = '${PICNIC}'`);
          try {
            await page.reload();
            await expect(entries(page)).toHaveCount(1);
            await expect(entries(page)).toContainText("Others coming: 1 adult, 1 kid · Childcare: 1 kid");
            await expect(headCount(page)).toContainText("1 kid needs childcare");
          } finally {
            sql(`delete from public.event_hosts where event_id = '${PICNIC}'`);
          }
        });

        test("who said Going in the list adds others on the event's page", async ({ page }) => {
          await page.goto(picnicPage);
          await expect(headCount(page)).toContainText("4 adults · 2 kids");
          await press(page, "Change answer");
          await press(page, "Increase Adults");
          await save(page);
          await expect(headCount(page)).toContainText("5 adults · 2 kids");
          await expect(headCount(page)).toContainText("Includes 3 others coming");
          await expect(summary(page)).toHaveText(["Going: You", "Others coming: 1 adult"]);
          await expect(entries(page)).toHaveCount(0);
          await expect(page.getByText(/need(s)? childcare$/)).toHaveCount(0);
        });
      });
    });
  }
});

test.describe("an event with a spot limit", () => {
  const canoePage = `/g/${GROUP_B}/calendar/${CANOE}`;
  const facts = (page: Page) => page.getByTestId("spot-facts").locator("p");
  const places = (page: Page) => page.getByTestId("answer-place").locator("p");
  const waiting = (page: Page) => page.getByRole("heading", { name: /^Waiting list · / });
  const waitingOrders = () =>
    sql(`select string_agg(coalesce(waiting_order::text, 'going'), ' ' order by waiting_order nulls first)
      from public.rsvps where event_id = '${CANOE}' and status = 'yes'`);

  /** The event two days from now, with `columns` set on it and a Going from each of `going`, in order. */
  const setUp = (columns: string, going: { email: string }[] = []) =>
    sql(`delete from public.events where id = '${CANOE}';
      insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time)
        select '${CANOE}', org_id, group_id, calendar_id, 'Canoe trip', now() + interval '2 days', now() + interval '2 days 2 hours'
        from public.events where id = '${SUNDAY_CLASS}';
      update public.events set ${columns} where id = '${CANOE}';
      ${going
        .map(
          ({ email }) => `insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
            select p.org_id, e.id, p.id, 'yes', (e.start_time at time zone o.timezone)::date
            from public.profiles p join public.events e on e.id = '${CANOE}' join public.organizations o on o.id = p.org_id
            where p.email = '${email}';`,
        )
        .join("\n")}`);
  test.afterAll(() => {
    sql(`delete from public.events where id = '${CANOE}'`);
  });

  for (const viewport of [PHONE, DESKTOP]) {
    test.describe(`at ${viewport.width}`, () => {
      test.use({ viewport });

      test.describe("the household's primary", () => {
        test.use({ persona: "householdPrimary" });

        test("sees the date is full, waits with their spouse, and moves in when a spot opens", async ({ page }) => {
          setUp("spot_limit = 2", [leadsB, oneGroup]);
          await page.goto(canoePage);
          await expect(facts(page)).toHaveText(["Full"]);
          await expect(places(page)).toHaveText(["This date is full. Answer Going to join the waiting list."]);
          await person(page, chloe.name).click();
          await answer(page, reply(page), "Going");
          await expect(page.getByText("You're number 1 on the waiting list.")).toBeVisible();
          await expect(places(page)).toHaveText(["Chloe is number 1 on the waiting list."]);
          await expect(page.getByText("You're going.")).toHaveCount(0);
          await expect(page.getByText("2 going", { exact: true })).toBeVisible();
          expect((await whosComing(page)).sort()).toEqual([leadsB.name, oneGroup.name].sort());

          sql(`delete from public.rsvps where event_id = '${CANOE}'
            and user_id in (select id from public.profiles where email in ('${leadsB.email}', '${oneGroup.email}'))`);
          await page.reload();
          await expect(page.getByText("You're going.")).toBeVisible();
          await expect(places(page)).toHaveCount(0);
          expect((await whosComing(page)).sort()).toEqual([chloe.name, henry.name]);
        });

        test("and another member answering at the same moment never share the last spot", async ({ page, browser, baseURL }) => {
          setUp("spot_limit = 2", [leadsB]);
          const other = await openAs(browser, baseURL!, "oneGroup");
          try {
            await Promise.all([page.goto(canoePage), other.page.goto(canoePage)]);
            await expect(facts(page)).toHaveText(["1 spot left"]);
            await expect(facts(other.page)).toHaveText(["1 spot left"]);
            await Promise.all([page, other.page].map((each) => answer(each, reply(each), "Going")));
            expect(waitingOrders()).toMatch(/^going going \d+$/);
            await Promise.all([page.reload(), other.page.reload()]);
            const line = page.getByText(/^You're (going|number 1 on the waiting list)\.$/);
            const otherLine = other.page.getByText(/^You're (going|number 1 on the waiting list)\.$/);
            const lines = [await line.textContent(), await otherLine.textContent()];
            expect(lines.sort()).toEqual(["You're going.", "You're number 1 on the waiting list."]);
          } finally {
            await other.context.close();
          }
        });

        test("and a member bringing one more at the same moment never share it either", async ({ page, browser, baseURL }) => {
          setUp("spot_limit = 3, ask_head_counts = true, allow_others = true, others_limit = 3", [leadsB, oneGroup]);
          const other = await openAs(browser, baseURL!, "oneGroup");
          try {
            await Promise.all([page.goto(canoePage), other.page.goto(canoePage)]);
            await expect(facts(page)).toHaveText(["1 spot left"]);
            await reply(page).getByRole("button", { name: "Going" }).click();
            await changeAnswer(other.page);
            await other.page.getByRole("button", { name: "Increase Adults" }).click();
            await Promise.all(
              [page, other.page].map(async (each) => {
                const done = each.waitForResponse((r) => r.url().includes("/rpc/rsvp_answer_set"));
                await each.getByRole("button", { name: "Save", exact: true }).click();
                await done;
              }),
            );
            const raised = sql(`select coalesce(sum(others_adults), 0) from public.event_answer_counts where event_id = '${CANOE}'`);
            // Whoever came first has the spot: the other waits, or is told it is gone.
            expect(waitingOrders()).toMatch(raised === "1" ? /^going going \d+$/ : /^going going going$/);
            if (raised === "1") {
              await expect(page.getByText("You're number 1 on the waiting list.")).toBeVisible();
            } else {
              expect(raised).toBe("0");
              await expect(other.page.getByText("No spots are left.")).toBeVisible();
            }
          } finally {
            await other.context.close();
          }
        });
      });

      test.describe("a member with a spot", () => {
        test.use({ persona: "oneGroup" });

        test("is told how many spots are left when their others don't fit", async ({ page }) => {
          setUp("spot_limit = 3, ask_head_counts = true, allow_others = true, others_limit = 3", [leadsB, oneGroup]);
          await page.goto(canoePage);
          await expect(facts(page)).toHaveText(["1 spot left"]);
          await changeAnswer(page);
          for (let added = 0; added < 2; added++) await page.getByRole("button", { name: "Increase Adults" }).click();
          await page.getByRole("button", { name: "Save", exact: true }).click();
          await expect(page.getByText("Only 1 spot is left.")).toBeVisible();
          expect(sql(`select count(*) from public.event_answer_counts where event_id = '${CANOE}' and others_adults > 0`)).toBe("0");
        });

        test("reads the size of the waiting list and nobody's name while names are kept from the group", async ({ page }) => {
          setUp("spot_limit = 1, show_attendee_list = false", [leadsB, henry, chloe]);
          const session = page.waitForRequest((r) => r.url().includes("/rest/v1/"));
          await page.goto(canoePage);
          // The couple waits as one answer.
          await expect(waiting(page)).toHaveText("Waiting list · 1");
          for (const { name } of [leadsB, henry, chloe]) await expect(page.locator("main").getByText(name)).toHaveCount(0);

          await answer(page, reply(page), "Going");
          await expect(page.getByText("You're number 2 on the waiting list.")).toBeVisible();
          const request = await session;
          const api = new URL(request.url()).origin;
          const headers = { apikey: request.headers().apikey, authorization: request.headers().authorization };
          const rows = await page.request.get(`${api}/rest/v1/rsvps?select=user_id&event_id=eq.${CANOE}`, { headers });
          expect(rows.ok()).toBe(true);
          expect(await rows.json()).toHaveLength(1);
        });

        test("can only answer Can't go once replies are closed", async ({ page }) => {
          setUp("reply_by = now() - interval '1 hour'");
          await page.goto(canoePage);
          await expect(facts(page)).toHaveText([/^Replies closed on .*\. You can still change to Can't go or lower your numbers\.$/]);
          await expect(reply(page).getByRole("button", { name: "Going" })).toBeDisabled();
          await expect(reply(page).getByRole("button", { name: "Maybe" })).toBeDisabled();
          await answer(page, reply(page), "Can't go");
          await expect(summary(page)).toHaveText(["Can't go: You"]);
        });
      });

      test.describe("the group's leader", () => {
        test.use({ persona: "leadsB" });

        test("sees who waits, in order, with names kept from the group", async ({ page }) => {
          setUp("spot_limit = 1, show_attendee_list = false", [leadsB, oneGroup, henry]);
          await page.goto(canoePage);
          await expect(waiting(page)).toHaveText("Waiting list · 2");
          await expect(page.getByTestId("waiting-list").getByRole("listitem")).toContainText([
            `1. ${oneGroup.name}`,
            `2. ${henry.name}`,
          ]);
        });
      });
    });
  }
});
