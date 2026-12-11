import type { Page } from "@playwright/test";
import { PASSWORD } from "./fixtures/personas";
import {
  addNewcomer,
  CHURCH_ORG,
  connectRock,
  createRecordsChurch,
  expect,
  journalMark,
  linkSuggested,
  openAsChurch,
  removeRecordsChurch,
  requestsSince,
  ROCK_KEYS,
  sql,
  test,
} from "./fixtures/recordsChurch";
import { CHURCH_NAME, NEWCOMER } from "./records-providers/rock/scenario.mjs";

// The consent box a person joining two42 sees at profile setup once their
// church sends new people to Rock, its absence while the church doesn't, and
// the one send that follows a ticked box. The church admin turns sending on
// against the fake records server, which answers with what a seeded Rock said
// to the same write key, and the newcomer's details reach it as a workflow
// entry. The church and the newcomer are the spec's own and afterAll deletes
// them.
test.describe.configure({ mode: "serial" });

const BOX = `Share my details with ${CHURCH_NAME}'s office`;

test.beforeAll(async ({ browser, baseURL }) => {
  await removeRecordsChurch([NEWCOMER.email]);
  await createRecordsChurch();
  const admin = await openAsChurch(browser, baseURL!, "admin");
  try {
    await connectRock(admin.context.request);
    await linkSuggested(admin.context.request);
  } finally {
    await admin.context.close();
  }
  // After linking, so the Link people list the recordings answer is the church's own people.
  addNewcomer(NEWCOMER);
});
test.afterAll(() => removeRecordsChurch([NEWCOMER.email]));

async function openContactStep(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(NEWCOMER.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign In" }).click();
  await page.waitForURL("**/profile/setup");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByLabel("Mobile phone", { exact: false })).toBeVisible();
}

test("while the church sends nobody, profile setup has no consent box", async ({ page }) => {
  await openContactStep(page);
  await expect(page.getByRole("checkbox", { name: /Share my details/ })).toHaveCount(0);
});

test.describe("the church admin", () => {
  test.use({ as: "admin" });

  test("turns on sending new people with a write key and a workflow type Rock lists", async ({ page }) => {
    const mark = journalMark();
    await page.goto("/admin/settings/church-records");
    await page.getByRole("button", { name: "Turn on" }).click();
    await page.getByRole("textbox", { name: "Write REST key" }).fill(ROCK_KEYS.write);
    await page.getByRole("button", { name: "Find workflow types" }).click();
    await page.getByRole("combobox", { name: "Choose a workflow type" }).click();
    await page.getByRole("option", { name: "two42 fixture new people" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible();
    await expect(page.getByText("two42 fixture new people")).toBeVisible();

    // The list came from Rock, and saving checked the workflow type with the write key.
    const asked = requestsSince(mark);
    expect(asked).toContain("GET /api/WorkflowTypes");
    expect(asked.some((request) => request.startsWith("POST /api/Workflows/WorkflowEntry/"))).toBe(true);
  });
});

test("a person joining sees the box unticked, ticks it and finishes setup, and Rock gets them once", async ({ page }) => {
  const mark = journalMark();
  await openContactStep(page);
  const box = page.getByRole("checkbox", { name: BOX });
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect(page.getByText("Sends your name, email and phone to the church office once")).toBeVisible();

  await page.getByLabel("Mobile phone", { exact: false }).fill(NEWCOMER.phone);
  await box.check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Household" })).toBeVisible();
  await page.getByRole("button", { name: "Find my household" }).click();
  await page.getByRole("button", { name: "Add household" }).click();
  await expect(page.getByRole("button", { name: "Add household" })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await page.waitForURL("**/dashboard");

  // The send runs after the response, so the fake's journal is polled for it.
  const state = () =>
    sql(`select state from public.records_intake_requests where org_id = '${CHURCH_ORG}';`);
  await expect.poll(state).toBe("sent");
  const sent = requestsSince(mark).filter((request) => request.startsWith("POST /api/Workflows/WorkflowEntry/"));
  expect(sent).toHaveLength(1);
});

test.describe("the church admin, afterwards", () => {
  test.use({ as: "admin" });

  test("sees one person sent", async ({ page }) => {
    await page.goto("/admin/settings/church-records");
    const sent = page.locator("dt", { hasText: /^Sent$/ }).locator("xpath=following-sibling::dd[1]");
    await expect(sent).toHaveText("1");
  });
});
