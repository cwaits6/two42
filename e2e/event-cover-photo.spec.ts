import { execFileSync } from "node:child_process";
import { crc32, deflateSync } from "node:zlib";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PASSWORD, PERSONAS } from "./fixtures/personas";

// Group B gets an event Leo made, with no permission of his own, that Isaac
// co-hosts. They add, change and remove its cover photo through the page, and
// Zoe, the group's leader, adds and deletes an event of her own with one.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const EVENT = "e5510000-0000-0000-0000-000000000001";
const TITLE = "Porch supper";
const ADDED_TITLE = "Orchard morning";
const WORDS = "Supper on the porch, Friday at six";
const CHANGED_WORDS = "An invitation card with a lantern";
const { householdPrimary, leadsC, oneGroup, twoGroups } = PERSONAS;
const API = process.env.NEXT_PUBLIC_SUPABASE_URL;

const CLEAR_SQL = `delete from public.events where id = '${EVENT}' or (group_id = '${GROUP_B}' and title = '${ADDED_TITLE}');`;
const profile = (email: string) => `(select id from public.profiles where email = '${email}')`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by)
    select '${EVENT}', e.org_id, e.group_id, e.calendar_id, '${TITLE}', now() + interval '1 day', now() + interval '1 day 2 hours', ${profile(twoGroups.email)}
    from public.events e where e.id = '${SUNDAY_CLASS}';
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select org_id, id, group_id, ${profile(oneGroup.email)} from public.events where id = '${EVENT}';
`;

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-Atq", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

/** A plain picture of the given size, as a person would pick it. */
function picture(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0], 8);
  const buffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height, 0x90))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { name: "picked.png", mimeType: "image/png", buffer };
}
const LANDSCAPE = picture(320, 180);
const UPRIGHT = picture(200, 280);

const files = (eventId: string) =>
  sql(`select name from storage.objects where bucket_id = 'event-images' and split_part(name, '/', 3) = '${eventId}' order by name;`)
    .split("\n")
    .filter(Boolean);

const eventUrl = (eventId = EVENT) => `/g/${GROUP_B}/calendar/${eventId}`;
const cover = (page: Page) => page.getByRole("button", { name: "View cover photo" });
const field = (page: Page) => page.getByRole("button", { name: /^(Add|Change|Remove) cover photo$/ });

async function pick(page: Page, file: typeof LANDSCAPE, startsOn: "Wide" | "Card") {
  await page.getByTestId("cover-photo-input").setInputFiles(file);
  const step = page.getByRole("dialog", { name: "Crop photo" });
  await expect(step.getByRole("button", { name: startsOn })).toHaveAttribute("aria-pressed", "true");
  await step.getByRole("button", { name: "Save photo" }).click();
  await expect(step).toHaveCount(0);
}

async function save(page: Page, eventId = EVENT) {
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL((url) => url.pathname === eventUrl(eventId));
}

/** Signs in through the API, as the phone app does. */
async function apiAs(request: APIRequestContext, email: string) {
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const session = await request.post(`${API}/auth/v1/token?grant_type=password`, {
    headers: { apikey },
    data: { email, password: PASSWORD },
  });
  expect(session.status()).toBe(200);
  const { access_token: token } = await session.json();
  const headers = { apikey, Authorization: `Bearer ${token}` };
  return {
    sign: (key: string) =>
      request.post(`${API}/storage/v1/object/sign/event-images/${key}`, { headers, data: { expiresIn: 60 } }),
    read: async () =>
      (await request.get(`${API}/rest/v1/events?id=eq.${EVENT}&select=id,cover_photo_url,cover_photo_description`, { headers })).json(),
  };
}

test.beforeAll(() => {
  sql(SETUP_SQL);
});
test.afterAll(async ({ browser, baseURL }) => {
  // The server removes a deleted event's files, and lets only the event's
  // church ask it to.
  sql(CLEAR_SQL);
  const { context, page } = await openAs(browser, baseURL!, "twoGroups");
  await page.request.post("/api/events/photos/clean-up");
  await context.close();
  expect(files(EVENT)).toEqual([]);
});

test("the person who made the event adds a cover photo with a description", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "twoGroups");
  await page.goto(`${eventUrl()}/edit`);
  await expect(field(page)).toHaveText(["Add cover photo"]);
  await pick(page, LANDSCAPE, "Wide");
  await page.getByLabel("Photo description").fill(WORDS);
  await save(page);

  await expect(page.getByRole("img", { name: WORDS })).toBeVisible();
  expect(files(EVENT)).toHaveLength(1);
  await cover(page).click();
  const viewer = page.getByRole("dialog");
  await expect(viewer.getByRole("img", { name: WORDS })).toBeVisible();
  await viewer.getByRole("button", { name: "Close" }).click();
  await expect(viewer).toHaveCount(0);
  await context.close();
});

test("a member of the group who is not a host sees it on every surface, with no control for it", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "householdPrimary");
  for (const path of [eventUrl(), `/g/${GROUP_B}/calendar`, `/g/${GROUP_B}/dashboard`, "/dashboard"]) {
    await page.goto(path);
    if (path.endsWith("/calendar")) await page.getByRole("radio", { name: "List" }).click();
    await expect(page.getByRole("img", { name: WORDS })).toBeVisible();
    await expect(field(page)).toHaveCount(0);
  }
  await page.goto(`${eventUrl()}/edit`);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await context.close();
});

test("a member of another group can't open the photo or read its description", async ({ browser, baseURL, request }) => {
  const { context, page } = await openAs(browser, baseURL!, "leadsC");
  await page.goto(eventUrl());
  await expect(cover(page)).toHaveCount(0);
  await expect(page.getByRole("img", { name: WORDS })).toHaveCount(0);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("img", { name: WORDS })).toHaveCount(0);
  await context.close();

  const [key] = files(EVENT);
  const member = await apiAs(request, householdPrimary.email);
  expect((await member.sign(key)).status()).toBe(200);
  expect(await member.read()).toHaveLength(1);
  const outsider = await apiAs(request, leadsC.email);
  expect((await outsider.sign(key)).ok()).toBe(false);
  expect(await outsider.read()).toEqual([]);
});

test("a co-host changes it, keeping the description to edit, and the old file is gone", async ({ browser, baseURL }) => {
  const [old] = files(EVENT);
  const { context, page } = await openAs(browser, baseURL!, "oneGroup");
  await page.goto(`${eventUrl()}/edit`);
  await expect(field(page)).toHaveText(["Change cover photo", "Remove cover photo"]);
  await pick(page, UPRIGHT, "Card");
  await expect(page.getByLabel("Photo description")).toHaveValue(WORDS);
  await page.getByLabel("Photo description").fill(CHANGED_WORDS);
  await save(page);

  await expect(page.getByRole("img", { name: CHANGED_WORDS })).toBeVisible();
  await expect.poll(() => files(EVENT)).toHaveLength(1);
  expect(files(EVENT)).not.toContain(old);
  await context.close();
});

test("a co-host removes it, and its description and file are gone", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "oneGroup");
  await page.goto(`${eventUrl()}/edit`);
  await page.getByRole("button", { name: "Remove cover photo" }).click();
  await expect(page.getByLabel("Photo description")).toHaveCount(0);
  await save(page);

  await expect(page.getByRole("heading", { name: TITLE, level: 1 })).toBeVisible();
  await expect(cover(page)).toHaveCount(0);
  await expect.poll(() => files(EVENT)).toEqual([]);
  expect(sql(`select count(*) from public.events where id = '${EVENT}' and cover_photo_description is not null;`)).toBe("0");
  await context.close();
});

test("a leader adds an event with a cover photo, and deleting the event deletes the file", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL!, "leadsB");
  await page.goto(`/g/${GROUP_B}/calendar/new`);
  await page.getByLabel("Title").fill(ADDED_TITLE);
  await pick(page, LANDSCAPE, "Wide");
  await page.getByRole("button", { name: "Save event" }).click();
  await page.waitForURL(/\/calendar\/[0-9a-f-]{36}$/);
  const added = page.url().split("/").pop()!;
  await expect(cover(page)).toBeVisible();
  // With no description, the photo has no name for a screen reader.
  await expect(cover(page).locator("xpath=preceding-sibling::img")).toHaveAttribute("alt", "");
  expect(files(added)).toHaveLength(1);

  await page.goto(`${eventUrl(added)}/edit`);
  await page.getByRole("button", { name: "Delete event" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete event" }).click();
  await page.waitForURL((url) => url.pathname === `/g/${GROUP_B}/calendar`);
  await expect.poll(() => files(added)).toEqual([]);
  await context.close();
});
