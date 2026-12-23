import { execFileSync } from "node:child_process";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, ORG_NAME, PASSWORD, PERSONAS, type PersonaKey } from "./fixtures/personas";

// Group B gets a one-time event Leo made and Isaac co-hosts, neither with a
// permission. Chloe is Maybe; Isaac can't go; Henry, the church admin and Zoe,
// who leads the group, have not answered. The church's Messages switch is on
// for the length of the file. Nothing here writes a readable message.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const EVENT = "e5470000-0000-0000-0000-0000000000e1";
const MESSAGE = "e5470000-0000-0000-0000-0000000000e2";
const REPORTED_TEXT = "Words from the event chat";
const EVENT_URL = `/g/${GROUP_B}/calendar/${EVENT}`;
const SETTING = "Chat for this event";
const NAMES_SETTING = "Let the group see who's coming";
const NEEDS_NAMES = "Turn on “Let the group see who's coming” to use the chat.";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const ORG = `(select id from public.organizations where name = '${ORG_NAME}')`;
const { oneGroup: isaac, twoGroups: leo, spouse: chloe } = PERSONAS;

// The reported message's own row goes with the event; its report does not.
const CLEAR_SQL = `
  delete from public.events where id = '${EVENT}';
  delete from public.reported_messages where message_id = '${MESSAGE}';
`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by)
    select '${EVENT}', e.org_id, e.group_id, e.calendar_id, 'Porch supper', now() + interval '3 days',
           now() + interval '3 days 1 hour', p.id
    from public.events e join public.profiles p on p.email = '${leo.email}' and p.org_id = e.org_id
    where e.id = '${SUNDAY_CLASS}';
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select e.org_id, e.id, e.group_id, p.id
    from public.events e join public.profiles p on p.org_id = e.org_id and p.email = '${isaac.email}'
    where e.id = '${EVENT}';
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select e.org_id, e.id, p.id, a.status, (e.start_time at time zone o.timezone)::date
    from (values ('${chloe.email}', 'maybe'), ('${isaac.email}', 'no')) as a (email, status)
    join public.profiles p on p.email = a.email
    join public.events e on e.id = '${EVENT}' and e.org_id = p.org_id
    join public.organizations o on o.id = e.org_id;
`;

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-Atq", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

const setMessages = (on: boolean) => sql(`update public.organizations set messages_enabled = ${on} where id = ${ORG}`);
const chatStored = () => sql(`select chat_enabled from public.events where id = '${EVENT}'`);
let messagesWasOn = false;

test.beforeAll(() => {
  messagesWasOn = sql(`select messages_enabled from public.organizations where id = ${ORG}`) === "t";
  setMessages(true);
  sql(SETUP_SQL);
});
test.afterAll(() => {
  sql(CLEAR_SQL);
  setMessages(messagesWasOn);
});

const setting = (page: Page) => page.getByRole("switch", { name: SETTING });
const card = (page: Page) => page.getByRole("region", { name: "Event chat" });

async function openForm(page: Page) {
  await page.goto(`${EVENT_URL}/edit`);
  await expect(page.getByRole("switch", { name: "Ask for RSVPs" })).toBeVisible();
}
async function save(page: Page) {
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/edit"));
}
async function openEvent(page: Page) {
  await page.goto(EVENT_URL);
  await expect(page.getByRole("heading", { name: "Porch supper", level: 1 })).toBeVisible();
}

/** The event's conversation as this person's own session reads it from the API. */
async function chatsRead(request: APIRequestContext, key: PersonaKey): Promise<number> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const session = await request.post(`${url}/auth/v1/token?grant_type=password`, {
    headers: { apikey },
    data: { email: PERSONAS[key].email, password: PASSWORD },
  });
  expect(session.status()).toBe(200);
  const { access_token: token } = await session.json();
  const read = await request.get(`${url}/rest/v1/conversations?select=id&event_id=eq.${EVENT}`, {
    headers: { apikey, Authorization: `Bearer ${token}` },
  });
  expect(read.status()).toBe(200);
  return (await read.json()).length;
}

for (const viewport of [PHONE, DESKTOP]) {
  test.describe(`a co-host with no permission, at ${viewport.width}`, () => {
    test.use({ viewport, persona: "oneGroup" });

    test("turns the chat off and on, and the card follows", async ({ page }) => {
      sql(`update public.events set chat_enabled = false where id = '${EVENT}'`);
      await openEvent(page);
      await expect(card(page)).toHaveCount(0);
      await openForm(page);
      await expect(setting(page)).not.toBeChecked();
      await setting(page).click();
      await save(page);
      expect(chatStored()).toBe("t");
      await openEvent(page);
      await expect(card(page)).toHaveCount(1);
    });
  });

  const people: [PersonaKey, string, boolean][] = [
    ["leadsB", "the group's leader, who has not answered", true],
    ["twoGroups", "the member who made the event", true],
    ["oneGroup", "a co-host who can't go", true],
    ["spouse", "a member who answered Maybe", true],
    ["householdPrimary", "a member who has not answered, whose spouse has", false],
    ["admin", "a church admin who has not answered", false],
  ];
  for (const [persona, who, inChat] of people) {
    test.describe(`at ${viewport.width}`, () => {
      test.use({ viewport, persona });

      test(`${who} ${inChat ? "has" : "does not have"} the way in`, async ({ page, request }) => {
        await openEvent(page);
        await expect(card(page)).toHaveCount(inChat ? 1 : 0);
        expect(await chatsRead(request, persona)).toBe(inChat ? 1 : 0);
        if (!inChat) return;
        await expect(card(page)).toContainText(
          "For the hosts and everyone going or maybe. Messages are in the two42 app.",
        );
        await card(page).getByRole("link", { name: "Open in the app" }).click();
        await page.waitForURL((url) => url.pathname === "/messages");
      });
    });
  }
}

test.describe("a member who changes their answer", () => {
  test.use({ persona: "spouse" });

  test("loses the way in with Can't go", async ({ page, request }) => {
    const answer = (status: string) =>
      sql(`update public.rsvps set status = '${status}' where event_id = '${EVENT}'
        and user_id = (select id from public.profiles where email = '${chloe.email}')`);
    answer("no");
    try {
      await openEvent(page);
      await expect(card(page)).toHaveCount(0);
      expect(await chatsRead(request, "spouse")).toBe(0);
    } finally {
      answer("maybe");
    }
  });
});

test.describe("the group's leader on the form", () => {
  test.use({ persona: "leadsB" });

  test("can't use the setting while the group can't see who's coming, and the chat is back after", async ({ page }) => {
    await openForm(page);
    await expect(setting(page)).toBeChecked();
    await page.getByRole("switch", { name: NAMES_SETTING }).click();
    await expect(setting(page)).not.toBeChecked();
    await expect(setting(page)).toBeDisabled();
    await expect(page.getByText(NEEDS_NAMES)).toBeVisible();
    await save(page);
    expect(chatStored()).toBe("t");
    await openEvent(page);
    await expect(card(page)).toHaveCount(0);

    await openForm(page);
    await page.getByRole("switch", { name: NAMES_SETTING }).click();
    await expect(setting(page)).toBeChecked();
    await save(page);
    await openEvent(page);
    await expect(card(page)).toHaveCount(1);
  });

  test("has no setting without RSVPs, and none on a new event that repeats or on a repeating one", async ({ page }) => {
    await openForm(page);
    await page.getByRole("switch", { name: "Ask for RSVPs" }).click();
    await expect(setting(page)).toHaveCount(0);

    await page.goto(`/g/${GROUP_B}/calendar/new`);
    await expect(setting(page)).not.toBeChecked();
    await page.getByRole("switch", { name: "Repeats" }).click();
    await expect(setting(page)).toHaveCount(0);

    await page.goto(`/g/${GROUP_B}/calendar/${SUNDAY_CLASS}/edit`);
    await expect(page.getByRole("switch", { name: "Ask for RSVPs" })).toBeVisible();
    await expect(setting(page)).toHaveCount(0);
  });

  test("sees neither the setting nor the card while the church has Messages off", async ({ page }) => {
    setMessages(false);
    try {
      await openEvent(page);
      await expect(card(page)).toHaveCount(0);
      await openForm(page);
      await expect(setting(page)).toHaveCount(0);
      await page.goto(`/g/${GROUP_B}/calendar/new`);
      await expect(page.getByRole("switch", { name: "Ask for RSVPs" })).toBeVisible();
      await expect(setting(page)).toHaveCount(0);
    } finally {
      setMessages(true);
    }
  });
});

test("a report outlives the event, for church admins, with nothing left to delete", async ({ browser, baseURL }) => {
  sql(`with c as (update public.conversations set last_seq = 1 where event_id = '${EVENT}' returning id, org_id),
      m as (insert into public.mls_messages (id, org_id, conversation_id, seq, content_type, epoch, ciphertext)
        select '${MESSAGE}', org_id, id, 1, 'application', 0, '\\x01' from c returning id, org_id, conversation_id)
    insert into public.mls_message_senders (message_id, org_id, conversation_id, profile_id)
      select m.id, m.org_id, m.conversation_id, p.id from m
      join public.profiles p on p.org_id = m.org_id and p.email = '${leo.email}'`);
  const reporter = await openAs(browser, baseURL!, "spouse");
  const sent = await reporter.page.request.post("/api/messages/reports", {
    data: { messageId: MESSAGE, text: REPORTED_TEXT },
  });
  expect(sent.status()).toBe(200);
  await reporter.context.close();

  const admin = await openAs(browser, baseURL!, "admin");
  const report = admin.page.getByRole("list", { name: "Open reports" }).getByRole("listitem").filter({ hasText: REPORTED_TEXT });
  await admin.page.goto("/admin/reports");
  await expect(report.getByRole("button", { name: "Delete message" })).toHaveCount(1);

  sql(`delete from public.events where id = '${EVENT}'`);
  await admin.page.reload();
  await expect(report).toHaveCount(1);
  await expect(report.getByRole("button", { name: "Delete message" })).toHaveCount(0);
  await report.getByRole("button", { name: "Dismiss" }).click();
  await expect(report).toHaveCount(0);
  await admin.context.close();
});
