import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { ORG_NAME, PASSWORD, PERSONAS } from "./fixtures/personas";

// A direct message between Isaac and Leo, built through the stack's Postgres
// container with three rows of ciphertext from Leo. Isaac reports the second
// through the app's own route, with the copies his phone would send: its
// text, the message before it and a photo, which he uploads to Storage as
// himself. He reports the third with text alone. The church admin is not in
// the direct message. Messages is turned on for the church for the spec and
// put back afterwards.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const STORAGE_CONTAINER = process.env.E2E_STORAGE_CONTAINER ?? "supabase_storage_small-group-hub";
const ORG = `(select id from public.organizations where name = '${ORG_NAME}')`;
const CONVERSATION = randomUUID();
const FIRST = randomUUID();
const REPORTED = randomUUID();
const OTHER = randomUUID();
const TAG = CONVERSATION.slice(0, 8);
const EARLIER_TEXT = `Earlier words ${TAG}`;
const REPORTED_TEXT = `Reported words ${TAG}`;
const OTHER_TEXT = `Other words ${TAG}`;
const PHOTO_NAME = "Photo 1 of 1 in the reported message";
// A 96 by 64 JPEG.
const PHOTO = Buffer.from(
  [
    "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQA",
    "AAABAAAAYKADAAQAAAABAAAAQAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmA",
    "CZjs+EJ+/8AAEQgAQABgAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQE",
    "AAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldY",
    "WVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk",
    "5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMR",
    "BAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdo",
    "aWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz",
    "9PX29/j5+v/bAEMACQkJCQkJEAkJEBYQEBAWHhYWFhYeJh4eHh4eJi4mJiYmJiYuLi4uLi4uLjc3Nzc3N0BAQEBASEhISEhISEhI",
    "SP/bAEMBCwwMEhESHxERH0szKjNLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS//dAAQA",
    "Bv/aAAwDAQACEQMRAD8ArA04GowacDXjs+lciQGnA1GDTgalkORKDTgaiBp4NSyXIkBpwNRg04GpZDkSA04GowacDSZLkSA04Gow",
    "acDUslyP/9CkDTgajBpwNeSz33IkBpwNRg04GpZDkSA04GowacDUslyJAaeDUQNOBqWS5EoNOBqMGnA1LIciQGnA1GDTgaTJcj//",
    "0c4GnA1GDTga8tnsuRIDTgajBpwNSyXIkBpwNRg04GpZDkSA04GowacDUslyJAaeDUQNOBqWQ5EoNOBqIGng1LJcj//SygacDUQN",
    "OBrzWem5EoNOBqMGnA1LJciQGnA1GDTgalkORIDTgajBpwNSyXIkBpwNRg04GpZLkSA04GowacDU2Icj/9k=",
  ].join(""),
  "base64",
);
let messagesWasOn = "f";
let reportId = "";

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

/** Stores the photo as the person's phone does: signed in as them, straight to Storage. */
async function uploadReportPhoto(request: APIRequestContext, email: string, key: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const session = await request.post(`${url}/auth/v1/token?grant_type=password`, {
    headers: { apikey },
    data: { email, password: PASSWORD },
  });
  expect(session.status()).toBe(200);
  const { access_token: token } = await session.json();
  return request.post(`${url}/storage/v1/object/report-photos/${key}`, {
    headers: { apikey, Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
    data: PHOTO,
  });
}

test.beforeAll(() => {
  messagesWasOn = sql(`select messages_enabled from public.organizations where id = ${ORG}`);
  sql(`update public.organizations set messages_enabled = true where id = ${ORG}`);
  // A direct_key no real pair can have, so it never collides with a direct
  // message the two already have on a shared stack.
  sql(`insert into public.conversations (id, org_id, kind, direct_key, created_by, last_seq)
    values ('${CONVERSATION}', ${ORG}, 'direct', 'e2e:${CONVERSATION}', ${LEO}, 3)`);
  sql(`insert into public.conversation_members (conversation_id, org_id, profile_id)
    values ('${CONVERSATION}', ${ORG}, ${ISAAC}), ('${CONVERSATION}', ${ORG}, ${LEO})`);
  sql(`insert into public.mls_messages (id, org_id, conversation_id, seq, content_type, epoch, ciphertext)
    values ('${FIRST}', ${ORG}, '${CONVERSATION}', 1, 'application', 0, '\\x01'),
           ('${REPORTED}', ${ORG}, '${CONVERSATION}', 2, 'application', 0, '\\x02'),
           ('${OTHER}', ${ORG}, '${CONVERSATION}', 3, 'application', 0, '\\x03')`);
  sql(`insert into public.mls_message_senders (message_id, org_id, conversation_id, profile_id)
    values ('${FIRST}', ${ORG}, '${CONVERSATION}', ${LEO}), ('${REPORTED}', ${ORG}, '${CONVERSATION}', ${LEO}),
           ('${OTHER}', ${ORG}, '${CONVERSATION}', ${LEO})`);
});

test.afterAll(async () => {
  // Deleting the direct message takes its reports, their earlier messages and
  // the removal with it, and lists the photo to be removed. No clean-up job
  // runs beside the suite, so the file goes here, and its listing once
  // Storage confirms it.
  try {
    sql(`delete from public.conversations where id = '${CONVERSATION}'`);
    if (reportId) {
      const key = `${sql(`select id from public.organizations where name = '${ORG_NAME}'`)}/reports/${reportId}/0.jpg`;
      const serviceKey = execFileSync("docker", ["exec", STORAGE_CONTAINER, "printenv", "SERVICE_KEY"], {
        encoding: "utf8",
      }).trim();
      const removal = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/report-photos/${key}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
      });
      if (removal.ok) {
        sql(`delete from public.storage_cleanup_pending where bucket = 'report-photos' and object_key = '${key}'`);
      }
    }
  } finally {
    sql(`update public.organizations set messages_enabled = ${messagesWasOn === "t"} where id = ${ORG}`);
  }
});

test("a member reports a message, and only what they sent with it reaches the church admin", async ({ browser, baseURL }) => {
  const reporter = await openAs(browser, baseURL!, "oneGroup");
  const response = await reporter.page.request.post("/api/messages/reports", {
    data: {
      messageId: REPORTED,
      text: REPORTED_TEXT,
      note: "Not kind",
      earlier: [{ messageId: FIRST, text: EARLIER_TEXT }],
      photoCount: 1,
    },
  });
  expect(response.status()).toBe(200);
  reportId = (await response.json()).id;
  const other = await reporter.page.request.post("/api/messages/reports", { data: { messageId: OTHER, text: OTHER_TEXT } });
  expect(other.status()).toBe(200);

  const org = sql(`select id from public.organizations where name = '${ORG_NAME}'`);
  const key = `${org}/reports/${reportId}/0.jpg`;
  // The sender can't put a photo on a report about them; the reporter can.
  expect((await uploadReportPhoto(reporter.page.request, PERSONAS.twoGroups.email, key)).ok()).toBe(false);
  expect((await uploadReportPhoto(reporter.page.request, PERSONAS.oneGroup.email, key)).status()).toBe(200);
  await reporter.context.close();

  const { context, page } = await openAs(browser, baseURL!, "admin");
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/admin/reports");
    await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
    const report = page.getByRole("list", { name: "Open reports" }).getByRole("listitem").filter({ hasText: REPORTED_TEXT });
    await expect(report).toHaveCount(1);
    await expect(report).toContainText(`From ${PERSONAS.twoGroups.name}`);
    await expect(report).toContainText(`Reported by ${PERSONAS.oneGroup.name}`);
    await expect(report).toContainText("Not kind");
    const earlier = report.getByRole("list", { name: "Earlier messages" }).getByRole("listitem");
    await expect(earlier).toHaveCount(1);
    await expect(earlier).toContainText(PERSONAS.twoGroups.name);
    await expect(earlier).toContainText(EARLIER_TEXT);
    const photo = report.getByRole("img", { name: PHOTO_NAME });
    await expect(photo).toBeVisible();
    // The signed link opens for the church admin: the photo itself loaded.
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(96);
    // The only words of this direct message on the page are the copies sent.
    await expect(page.getByText(REPORTED_TEXT)).toHaveCount(1);
    await expect(page.getByText(EARLIER_TEXT)).toHaveCount(1);
    await expect(page.getByRole("link", { name: /conversation|open message/i })).toHaveCount(0);
  }
  await context.close();
});

test("the report's photo opens for no one but a church admin", async ({ browser, baseURL }) => {
  const org = sql(`select id from public.organizations where name = '${ORG_NAME}'`);
  const { context, page } = await openAs(browser, baseURL!, "oneGroup");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  for (const email of [PERSONAS.oneGroup.email, PERSONAS.twoGroups.email, PERSONAS.leadsB.email]) {
    const session = await page.request.post(`${url}/auth/v1/token?grant_type=password`, {
      headers: { apikey },
      data: { email, password: PASSWORD },
    });
    expect(session.status(), email).toBe(200);
    const { access_token: token } = await session.json();
    expect(token, email).toBeTruthy();
    const read = await page.request.get(`${url}/storage/v1/object/authenticated/report-photos/${org}/reports/${reportId}/0.jpg`, {
      headers: { apikey, Authorization: `Bearer ${token}` },
    });
    expect(read.ok(), email).toBe(false);
  }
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

// The phone app's Reports page reads this route.
test("the reports route answers a church admin alone, with the page's own report", async ({ browser, baseURL }) => {
  for (const persona of ["oneGroup", "leadsB"] as const) {
    const { context, page } = await openAs(browser, baseURL!, persona);
    const refused = await page.request.get("/api/admin/reports");
    expect(refused.status(), persona).toBe(403);
    expect(await refused.text(), persona).not.toContain(REPORTED_TEXT);
    await context.close();
  }
  const { context, page } = await openAs(browser, baseURL!, "admin");
  const answer = await page.request.get("/api/admin/reports");
  expect(answer.status()).toBe(200);
  expect(answer.headers()["cache-control"]).toContain("no-store");
  const body = await answer.json();
  const report = body.reports.find((r: { id: string }) => r.id === reportId);
  expect(report).toMatchObject({ reported_text: REPORTED_TEXT, note: "Not kind", photo_count: 1, earlier: [{ body: EARLIER_TEXT }] });
  expect(body.photos[reportId]).toHaveLength(1);
  await context.close();
});

test("a church admin dismisses a report and it leaves the list", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "admin");
  await page.goto("/admin/reports");
  const report = page.getByRole("list", { name: "Open reports" }).getByRole("listitem").filter({ hasText: OTHER_TEXT });
  await report.getByRole("button", { name: "Dismiss" }).click();
  await expect(report).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(OTHER_TEXT)).toHaveCount(0);
  await expect(page.getByText(REPORTED_TEXT)).toHaveCount(1);
  await context.close();
});

test("a church admin deletes a reported message and its report shows as removed", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "admin");
  await page.goto("/admin/reports");
  const open = page.getByRole("list", { name: "Open reports" }).getByRole("listitem").filter({ hasText: REPORTED_TEXT });
  await open.getByRole("button", { name: "Delete message" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete this message?" });
  await expect(dialog).toContainText("Removed by the church");
  await dialog.getByRole("button", { name: "Delete message" }).click();
  // The dialog closes only once the server has recorded the removal.
  await expect(dialog).toBeHidden();
  await expect(open).toHaveCount(0);

  await page.reload();
  await expect(open).toHaveCount(0);
  const removed = page.getByRole("list", { name: "Removed messages" }).getByRole("listitem").filter({ hasText: REPORTED_TEXT });
  await expect(removed).toHaveCount(1);
  await expect(removed).toContainText(`From ${PERSONAS.twoGroups.name}`);
  await expect(removed).toContainText(`Removed by ${PERSONAS.admin.name}`);
  await expect(removed.getByRole("button")).toHaveCount(0);
  // The row the phones act on names the message and the church admin.
  expect(
    sql(`select count(*) from public.message_removals r join public.profiles p on p.id = r.removed_by
      where r.message_id = '${REPORTED}' and p.email = '${PERSONAS.admin.email}'`),
  ).toBe("1");
  await context.close();
});
