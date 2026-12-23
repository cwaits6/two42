import { execFileSync } from "node:child_process";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PASSWORD, PERSONAS } from "./fixtures/personas";

// What people say with an answer: a note, food needs and answers to the hosts'
// questions. The hooks add two Group B events for it, Fall banquet, whose
// question the leader adds through the page, and Coffee hour, which asks for
// nothing, and a Supper club note of Henry's in a rotation of its own.
//
// Henry and Chloe are a household. The writer and the hosts read a note; the
// person named and the hosts read food needs and choices; the household and
// the hosts read what their others chose. Each is read back through the API
// too, since a page that leaves a value out still lets it be read there.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const BANQUET = "e5390000-0000-0000-0000-000000000001";
const COFFEE = "e5390000-0000-0000-0000-000000000002";
const ROTATION = "e5390000-0000-0000-0000-000000000003";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const CALENDAR = `/g/${GROUP_B}/calendar`;
const { oneGroup, householdPrimary: henry, spouse: chloe } = PERSONAS;
const SUPPER_NOTE = "Shellfish makes Henry ill";

const CLEAR_SQL = `
  delete from public.events where id in ('${BANQUET}', '${COFFEE}');
  delete from public.supper_rotations where id = '${ROTATION}';
`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, ask_head_counts, allow_others, others_limit)
    select e.id, s.org_id, s.group_id, s.calendar_id, e.title, now() + e.after, now() + e.after + interval '2 hours', e.asks, e.asks, 2
    from public.events s, (values
      ('${BANQUET}'::uuid, 'Fall banquet', interval '2 days', true),
      ('${COFFEE}'::uuid, 'Coffee hour', interval '3 days', false)) as e (id, title, after, asks)
    where s.id = '${SUNDAY_CLASS}';
  insert into public.supper_rotations (id, org_id, group_id, title, format, starts_on, ends_on, signup_closes_on, repeat_kind, repeat_weeks, weekday)
    select '${ROTATION}', org_id, id, 'Banquet suppers', 'new_tables', '2041-09-01', '2041-12-01', '2041-08-25', 'weeks', 4, 0
    from public.groups where id = '${GROUP_B}';
  with party as (
    insert into public.supper_parties (org_id, rotation_id, group_id)
      select org_id, id, group_id from public.supper_rotations where id = '${ROTATION}' returning *
  ), member as (
    insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id)
      select party.org_id, party.id, p.id, party.rotation_id, party.group_id
      from party join public.profiles p on p.email = '${henry.email}'
  )
  insert into public.supper_party_notes (org_id, party_id, rotation_id, group_id, food_notes)
    select org_id, id, rotation_id, group_id, '${SUPPER_NOTE}' from party;
`;

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-Atq", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

const eventPage = (id: string) => `${CALENDAR}/${id}`;
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const reply = (page: Page) => page.getByRole("group", { name: "Your reply" });
async function pick(page: Page, name: string) {
  await reply(page).getByRole("button", { name, exact: true }).click();
  // The card can fold under the mouse, and Add to calendar opens over it on hover.
  await page.mouse.move(0, 0);
}
const person = (page: Page, name: string) =>
  page.getByRole("group", { name: "Who is this reply for?" }).getByRole("checkbox", { name, exact: true });
const summary = (page: Page) => page.getByTestId("household-summary").locator("p");
const note = (page: Page) => page.getByLabel("Note to the hosts");
const meal = (page: Page, who?: string) =>
  page.getByRole("group", { name: who ? `Meal · Required ${who}` : "Meal · Required", exact: true });
const section = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const answers = (id: string) =>
  sql(`select string_agg(p.first_name || ':' || r.status, ',' order by p.first_name)
    from public.rsvps r join public.profiles p on p.id = r.user_id where r.event_id = '${id}'`);

async function save(page: Page) {
  const saved = page.waitForResponse((r) => r.url().includes("/rpc/rsvp_answer_set"));
  await press(page, "Save");
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Change answer" })).toBeVisible();
}

/** Every row of these tables this person can read for an event, straight from the API. */
async function readAs(request: APIRequestContext, email: string, eventId: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const session = await request.post(`${url}/auth/v1/token?grant_type=password`, {
    headers: { apikey },
    data: { email, password: PASSWORD },
  });
  const headers = { apikey, authorization: `Bearer ${(await session.json()).access_token}` };
  const rows = async (path: string) => {
    const response = await request.get(`${url}/rest/v1/${path}`, { headers });
    expect(response.ok(), path).toBe(true);
    return (await response.json()) as Record<string, unknown>[];
  };
  const asHost = async (fn: string) => {
    const response = await request.post(`${url}/rest/v1/rpc/${fn}`, {
      headers,
      data: { _event_id: eventId, _occurrence_date: sql(`select max(occurrence_date) from public.rsvps where event_id = '${eventId}'`) },
    });
    return response.ok() ? ((await response.json()) as unknown[]) : [];
  };
  const forEvent = `event_id=eq.${eventId}`;
  return {
    notes: (await rows(`event_answer_notes?select=note&${forEvent}`)).map((r) => r.note).sort(),
    shortAnswers: await rows(`event_short_answers?select=answer&${forEvent}`),
    foodNeeds: (await rows(`event_answer_food_needs?select=food_needs&${forEvent}`)).map((r) => r.food_needs).sort(),
    choices: (await rows(`event_choice_answers?select=event_question_choices(label)&${forEvent}`)).length,
    others: (await rows(`event_others_choices?select=people,event_answer_counts!inner(event_id)&event_answer_counts.event_id=eq.${eventId}`)).length,
    hostReads: [
      ...(await asHost("event_food_needs")),
      ...(await asHost("event_choice_totals")),
      ...(await asHost("event_attendee_choices")),
    ].length,
  };
}
const NOTHING = { notes: [], shortAnswers: [], foodNeeds: [], choices: 0, others: 0, hostReads: 0 };

test.beforeAll(() => {
  sql(SETUP_SQL);
});
test.afterAll(() => {
  sql(CLEAR_SQL);
});

for (const viewport of [PHONE, DESKTOP]) {
  test.describe(`at ${viewport.width}`, () => {
    test.use({ viewport });

    test.beforeAll(() => {
      sql(SETUP_SQL);
    });

    test.describe("the group's leader", () => {
      test.use({ persona: "leadsB" });

      test("adds a required question and asks about food needs", async ({ page }) => {
        await page.goto(`${eventPage(BANQUET)}/edit`);
        await press(page, "Add question");
        await press(page, "Choose one");
        await page.getByRole("textbox", { name: "Question", exact: true }).fill("Meal");
        await page.getByRole("textbox", { name: "Choice 1", exact: true }).fill("Chicken");
        await page.getByRole("textbox", { name: "Choice 2", exact: true }).fill("Vegetarian");
        await page.getByRole("checkbox", { name: "Required" }).click();
        await page.getByRole("switch", { name: "Ask about food needs" }).click();
        await press(page, "Save changes");
        await page.waitForURL((url) => url.pathname === eventPage(BANQUET));
        expect(sql(`select kind || ':' || prompt || ':' || is_required from public.event_questions where event_id = '${BANQUET}'`)).toBe(
          "choice:Meal:true",
        );
      });
    });

    test.describe("a member of a household", () => {
      test.use({ persona: "householdPrimary" });

      test("goes from a quick Going to the event's page, and answers for themselves alone", async ({ page }) => {
        await page.goto(CALENDAR);
        if (viewport === DESKTOP) await page.getByRole("radio", { name: "List" }).click();
        const row = page
          .locator("div")
          .filter({ has: page.getByRole("link", { name: "Fall banquet", exact: true }) })
          .filter({ has: reply(page) })
          .last();
        await row.getByRole("button", { name: "Going", exact: true }).click();
        await page.waitForURL((url) => url.pathname === eventPage(BANQUET));
        await expect(reply(page).getByRole("button", { name: "Going", exact: true })).toHaveAttribute("aria-pressed", "true");
        await expect(person(page, "You")).toBeChecked();
        await expect(person(page, chloe.name)).not.toBeChecked();
        await expect(page.getByText("Others coming")).toHaveCount(0);
        await expect(page.getByLabel("Food needs or allergies")).toHaveValue(SUPPER_NOTE);

        await press(page, "Save");
        await expect(page.getByText("Answer every required question.")).toBeVisible();
        expect(answers(BANQUET)).toBe("");

        await meal(page).getByRole("button", { name: "Chicken" }).click();
        await page.getByLabel("Food needs or allergies").fill("No shellfish");
        await save(page);
        expect(answers(BANQUET)).toBe("Henry:yes");
        await page.waitForURL((url) => !url.searchParams.has("answer"));
        expect(sql(`select food_notes from public.supper_party_notes where rotation_id = '${ROTATION}'`)).toBe(SUPPER_NOTE);
      });

      test("adds their spouse and another adult, with a choice for each and one note", async ({ page }) => {
        await page.goto(eventPage(BANQUET));
        await press(page, "Change answer");
        await expect(page.getByLabel("Food needs or allergies")).toHaveValue("No shellfish");
        await person(page, chloe.name).click();
        await pick(page, "Going");
        await expect(page.getByLabel("Food needs or allergies: Chloe")).toHaveValue("");
        await page.getByLabel("Food needs or allergies: Chloe").fill("No dairy");
        await meal(page, "Chloe").getByRole("button", { name: "Vegetarian" }).click();
        await press(page, "Increase Adults");
        await note(page).fill("We can bring chairs");
        await press(page, "Save");
        await expect(page.getByText("Choose for each of your others coming.")).toBeVisible();
        await press(page, "Increase Chicken");
        await save(page);
        await expect(summary(page)).toHaveText(["Going: You and Chloe", "Others coming: 1 adult"]);
      });
    });

    test.describe("the spouse", () => {
      test.use({ persona: "spouse" });

      test("reads what was saved for them and no one else's, and leaves the other's alone", async ({ page, request }) => {
        await page.goto(eventPage(BANQUET));
        await expect(page.getByText("We can bring chairs")).toHaveCount(0);
        await press(page, "Change answer");
        await expect(note(page)).toHaveValue("");
        await expect(page.getByLabel("Food needs or allergies")).toHaveValue("No dairy");
        await expect(meal(page).getByRole("button", { name: "Vegetarian" })).toHaveAttribute("aria-pressed", "true");
        await person(page, henry.name).click();
        await expect(page.getByLabel("Food needs or allergies: Henry")).toHaveValue("");
        await expect(meal(page, "Henry").locator('[aria-pressed="true"]')).toHaveCount(0);
        await note(page).fill("Leaving early");
        await save(page);

        expect(await readAs(request, chloe.email, BANQUET)).toEqual({
          ...NOTHING,
          notes: ["Leaving early"],
          foodNeeds: ["No dairy"],
          choices: 1,
          others: 1,
        });
        expect(await readAs(request, henry.email, BANQUET)).toMatchObject({
          notes: ["We can bring chairs"],
          foodNeeds: ["No shellfish"],
        });
      });
    });

    test.describe("the event's host", () => {
      test.use({ persona: "leadsB" });

      test("sees every note, choice and food need, and the counts with others in them", async ({ page }) => {
        await page.goto(eventPage(BANQUET));
        const said = section(page, "Notes and answers");
        await expect(said.getByTestId("choice-totals")).toContainText("Chicken 2 · Vegetarian 1");
        await expect(said.getByTestId("said-entry")).toHaveCount(1);
        for (const line of [
          `${henry.name}: We can bring chairs`,
          `${chloe.name}: Leaving early`,
          `${henry.name}: Chicken`,
          `${chloe.name}: Vegetarian`,
        ]) {
          await expect(said.getByText(line, { exact: true })).toBeVisible();
        }
        await expect(section(page, "Food needs").getByRole("listitem")).toHaveText([
          `${chloe.name}: No dairy`,
          `${henry.name}: No shellfish`,
        ]);
        await expect(page.getByTestId("household-entry")).toContainText("Others coming: 1 adult · Others coming: 1 Chicken");
      });
    });

    test.describe("another member", () => {
      test.use({ persona: "oneGroup" });

      test("sees who's coming and nothing they said, on the page or through the API", async ({ page, request }) => {
        await page.goto(eventPage(BANQUET));
        await expect(page.getByRole("heading", { name: "Who's coming" })).toBeVisible();
        await expect(section(page, "Notes and answers")).toHaveCount(0);
        await expect(section(page, "Food needs")).toHaveCount(0);
        for (const said of ["We can bring chairs", "Leaving early", "No dairy", "No shellfish", "1 Chicken"]) {
          await expect(page.getByText(said)).toHaveCount(0);
        }
        expect(await readAs(request, oneGroup.email, BANQUET)).toEqual(NOTHING);
      });
    });

    test.describe("someone writing a note on an answer that isn't theirs", () => {
      test.use({ persona: "householdPrimary" });

      test("keeps no answer of their own, and only they and the hosts read it until the last answer goes", async ({
        page,
        browser,
        baseURL,
        request,
      }) => {
        await page.goto(eventPage(COFFEE));
        // One tap saves on an event that asks for nothing, so the note goes on through Change answer.
        await person(page, "You").click();
        await person(page, chloe.name).click();
        const tapped = page.waitForResponse((r) => r.url().includes("/rpc/rsvp_set_for"));
        await pick(page, "Going");
        expect((await tapped).ok()).toBe(true);
        expect(answers(COFFEE)).toBe("Chloe:yes");

        const host = await openAs(browser, baseURL!, "leadsB");
        const spouse = await openAs(browser, baseURL!, "spouse");
        try {
          await expect(summary(page)).toHaveText(["Going: Chloe"]);
          await press(page, "Change answer");
          await person(page, "You").click();
          await person(page, chloe.name).click();
          await note(page).fill("Chloe needs a ride");
          await save(page);

          await page.reload();
          await press(page, "Change answer");
          await expect(person(page, "You")).toBeChecked();
          await expect(reply(page).locator('[aria-pressed="true"]')).toHaveCount(0);
          await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
          await expect(note(page)).toHaveValue("Chloe needs a ride");
          await person(page, "You").click();
          await person(page, chloe.name).click();
          await note(page).fill("Chloe needs a lift");
          await save(page);
          expect(answers(COFFEE)).toBe("Chloe:yes");

          await host.page.goto(eventPage(COFFEE));
          await expect(host.page.getByText("1 going", { exact: false }).first()).toBeVisible();
          await expect(section(host.page, "Notes and answers").getByText(`${henry.name}: Chloe needs a lift`)).toBeVisible();

          await spouse.page.goto(eventPage(COFFEE));
          await expect(spouse.page.getByText("Chloe needs a lift")).toHaveCount(0);
          expect((await readAs(request, chloe.email, COFFEE)).notes).toEqual([]);
          await press(spouse.page, "Change answer");
          const cleared = spouse.page.waitForResponse((r) => r.url().includes("/rpc/rsvp_set_for"));
          await pick(spouse.page, "Going");
          expect((await cleared).ok()).toBe(true);

          await host.page.reload();
          await expect(host.page.getByRole("heading", { name: "Coffee hour" })).toBeVisible();
          await expect(host.page.getByText("Chloe needs a lift")).toHaveCount(0);
        } finally {
          await host.context.close();
          await spouse.context.close();
        }
      });
    });
  });
}
