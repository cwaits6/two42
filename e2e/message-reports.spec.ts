import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, openAs, test } from "./fixtures/auth";
import { ORG_NAME, PERSONAS } from "./fixtures/personas";

// A direct message between Isaac and Leo, built through the stack's Postgres
// container with two rows of ciphertext from Leo. Isaac reports the second
// through the app's own route, with the copy his phone would send. The church
// admin is not in the direct message. Messages is turned on for the church
// for the spec and put back afterwards.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const ORG = `(select id from public.organizations where name = '${ORG_NAME}')`;
const CONVERSATION = randomUUID();
const FIRST = randomUUID();
const REPORTED = randomUUID();
const REPORTED_TEXT = `Reported words ${CONVERSATION.slice(0, 8)}`;
let messagesWasOn = "f";

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-qAt", "-c", query],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

const person = (email: string) => `(select id from public.profiles where email = '${email}' and org_id = ${ORG})`;
const ISAAC = person(PERSONAS.oneGroup.email);
const LEO = person(PERSONAS.twoGroups.email);

test.beforeAll(() => {
  messagesWasOn = sql(`select messages_enabled from public.organizations where id = ${ORG}`);
  sql(`update public.organizations set messages_enabled = true where id = ${ORG}`);
  // A direct_key no real pair can have, so it never collides with a direct
  // message the two already have on a shared stack.
  sql(`insert into public.conversations (id, org_id, kind, direct_key, created_by, last_seq)
    values ('${CONVERSATION}', ${ORG}, 'direct', 'e2e:${CONVERSATION}', ${LEO}, 2)`);
  sql(`insert into public.conversation_members (conversation_id, org_id, profile_id)
    values ('${CONVERSATION}', ${ORG}, ${ISAAC}), ('${CONVERSATION}', ${ORG}, ${LEO})`);
  sql(`insert into public.mls_messages (id, org_id, conversation_id, seq, content_type, epoch, ciphertext)
    values ('${FIRST}', ${ORG}, '${CONVERSATION}', 1, 'application', 0, '\\x01'),
           ('${REPORTED}', ${ORG}, '${CONVERSATION}', 2, 'application', 0, '\\x02')`);
  sql(`insert into public.mls_message_senders (message_id, org_id, conversation_id, profile_id)
    values ('${FIRST}', ${ORG}, '${CONVERSATION}', ${LEO}), ('${REPORTED}', ${ORG}, '${CONVERSATION}', ${LEO})`);
});

test.afterAll(() => {
  sql(`delete from public.conversations where id = '${CONVERSATION}'`);
  sql(`update public.organizations set messages_enabled = ${messagesWasOn === "t"} where id = ${ORG}`);
});

test("a member reports a message, and only its reported copy reaches the church admin", async ({ browser, baseURL }) => {
  const reporter = await openAs(browser, baseURL!, "oneGroup");
  const response = await reporter.page.request.post("/api/messages/reports", {
    data: { messageId: REPORTED, text: REPORTED_TEXT, note: "Not kind" },
  });
  expect(response.status()).toBe(200);
  await reporter.context.close();

  const { context, page } = await openAs(browser, baseURL!, "admin");
  await page.goto("/admin/reports");
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  const report = page.getByRole("listitem").filter({ hasText: REPORTED_TEXT });
  await expect(report).toHaveCount(1);
  await expect(report).toContainText(`From ${PERSONAS.twoGroups.name}`);
  await expect(report).toContainText(`Reported by ${PERSONAS.oneGroup.name}`);
  await expect(report).toContainText("Not kind");
  // The only words of this direct message on the page are the reported copy.
  await expect(page.getByText(REPORTED_TEXT)).toHaveCount(1);
  await expect(page.getByRole("link", { name: /message|conversation/i })).toHaveCount(0);
  await context.close();
});

// The web has no page for a conversation: this fails if one is added that
// serves a direct message to a church admin who isn't in it.
test("no web address shows a church admin a direct message they aren't in", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "admin");
  for (const path of [`/messages/${CONVERSATION}`, `/admin/messages/${CONVERSATION}`, `/admin/reports/${CONVERSATION}`]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByText(REPORTED_TEXT)).toHaveCount(0);
  }
  await context.close();
});

test("a member can't open Reports", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "oneGroup");
  await page.goto("/admin/reports");
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText(REPORTED_TEXT)).toHaveCount(0);
  await context.close();
});

test("a church admin dismisses the report and it leaves the list", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "admin");
  await page.goto("/admin/reports");
  const report = page.getByRole("listitem").filter({ hasText: REPORTED_TEXT });
  await report.getByRole("button", { name: "Dismiss" }).click();
  await expect(report).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(REPORTED_TEXT)).toHaveCount(0);
  await context.close();
});
