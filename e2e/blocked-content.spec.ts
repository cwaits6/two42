import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { encryptBody } from "../lib/prayer/crypto";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";
import { prayerKeys } from "./fixtures/prayerKeys";

// Blocking hides a person's posts from the person who blocked them, in row
// security; blocked_content_suite.sql proves the rules. This guards what each
// person is shown: Isaac blocks Leo, and Leo's prayer request, his comment on
// Zoe's request and his announcement comment are gone for Isaac and still
// there for Henry. Leo's posts, Zoe's request and the block are written through
// the stack's own Postgres container and deleted in beforeAll and afterAll.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const ANNOUNCEMENT = "a1000000-0000-0000-0000-000000000002";
const ANNOUNCEMENT_TITLE = "Parking lot repaving next week";
const LEO_REQUEST = "Block boundary check: please pray for my new job.";
const ZOE_REQUEST = "Block boundary check: pray for the retreat planning.";
const LEO_COMMENT = "Block boundary check: praying for the retreat too.";
const LEO_ANNOUNCEMENT_COMMENT = "Block boundary check: I can help with the cones.";

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-At", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

const profileId = (email: string) => `(select id from public.profiles where email = '${email}')`;
const LEO = profileId(PERSONAS.twoGroups.email);
const ISAAC = profileId(PERSONAS.oneGroup.email);
const ZOE = profileId(PERSONAS.leadsB.email);

function cleanUp() {
  sql(`delete from public.blocked_people where blocker_id = ${ISAAC} and blocked_id = ${LEO};
       delete from public.prayer_requests where group_id = '${GROUP_B}'
         and body in ('${LEO_REQUEST}', '${ZOE_REQUEST}');
       delete from public.announcement_comments where announcement_id = '${ANNOUNCEMENT}'
         and body = '${LEO_ANNOUNCEMENT_COMMENT}';`);
}

test.beforeAll(() => {
  cleanUp();
  const org = sql(`select org_id from public.groups where id = '${GROUP_B}';`);
  const zoeRequest = randomUUID();
  const comment = randomUUID();
  const sealed = encryptBody(prayerKeys(), org, comment, LEO_COMMENT);
  sql(`insert into public.prayer_requests (org_id, group_id, author_id, body) values
         ('${org}', '${GROUP_B}', ${LEO}, '${LEO_REQUEST}');
       insert into public.prayer_requests (id, org_id, group_id, author_id, body) values
         ('${zoeRequest}', '${org}', '${GROUP_B}', ${ZOE}, '${ZOE_REQUEST}');
       insert into public.prayer_comments (id, org_id, request_id, writer_id, body_ciphertext) values
         ('${comment}', '${org}', '${zoeRequest}', ${LEO}, '${sealed}');
       insert into public.announcement_comments (org_id, announcement_id, author_id, body) values
         ('${org}', '${ANNOUNCEMENT}', ${LEO}, '${LEO_ANNOUNCEMENT_COMMENT}');
       insert into public.blocked_people (org_id, blocker_id, blocked_id) values
         ('${org}', ${ISAAC}, ${LEO});`);
});
test.afterAll(() => cleanUp());

const prayerCard = (page: Page, text: string) => page.getByRole("article").filter({ hasText: text });
const announcementCard = (page: Page) => page.getByRole("article").filter({ hasText: ANNOUNCEMENT_TITLE });

test.describe("the person who blocked", () => {
  test.use({ persona: "oneGroup" });

  test("sees none of the blocked person's request or comments", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/prayer`);
    await expect(prayerCard(page, ZOE_REQUEST)).toHaveCount(1);
    await expect(prayerCard(page, LEO_REQUEST)).toHaveCount(0);
    await expect(page.getByText(LEO_COMMENT)).toHaveCount(0);

    await page.goto(`/g/${GROUP_B}/announcements`);
    await expect(announcementCard(page)).toHaveCount(1);
    await expect(page.getByText(LEO_ANNOUNCEMENT_COMMENT)).toHaveCount(0);
  });
});

test.describe("another member of the group", () => {
  test.use({ persona: "householdPrimary" });

  test("still sees the request and both comments", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/prayer`);
    await expect(prayerCard(page, LEO_REQUEST)).toHaveCount(1);
    await expect(prayerCard(page, ZOE_REQUEST).getByText(LEO_COMMENT)).toBeVisible();

    await page.goto(`/g/${GROUP_B}/announcements`);
    await expect(announcementCard(page).getByText(LEO_ANNOUNCEMENT_COMMENT)).toBeVisible();
  });
});

test.describe("the person who blocked, after unblocking", () => {
  test.use({ persona: "oneGroup" });

  test("sees the request and comments again", async ({ page }) => {
    sql(`delete from public.blocked_people where blocker_id = ${ISAAC} and blocked_id = ${LEO};`);
    await page.goto(`/g/${GROUP_B}/prayer`);
    await expect(prayerCard(page, LEO_REQUEST)).toHaveCount(1);
    await expect(prayerCard(page, ZOE_REQUEST).getByText(LEO_COMMENT)).toBeVisible();
  });
});
