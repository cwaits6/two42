import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, GROUP_C, PERSONAS } from "./fixtures/personas";

// Reactions and comments are read and written with the member's own session,
// so row security decides who sees them; announcement_responses_suite.sql
// proves the rules. This guards what each person is shown: Group B's members
// react to and comment on a Group B announcement, its leader deletes a
// member's comment, and someone in another group sees none of it.
// Both hooks clear the seeded announcement's reactions and comments through
// the stack's own Postgres container. Tests run in order.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const ANNOUNCEMENT = "a1000000-0000-0000-0000-000000000002";
const TITLE = "Parking lot repaving next week";
const ISAAC_TEXT = "Thanks for the notice. We will come in by the street.";
const LEO_TEXT = "I can help direct cars on Monday.";
const LEO_EDITED = "I can help direct cars on Monday and Tuesday.";
const PAGE = `/g/${GROUP_B}/announcements`;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

function clearResponses() {
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-c",
      `delete from public.announcement_reactions where announcement_id = '${ANNOUNCEMENT}';
       delete from public.announcement_comments where announcement_id = '${ANNOUNCEMENT}';`],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

test.beforeAll(() => clearResponses());
test.afterAll(() => clearResponses());

const card = (page: Page) => page.getByRole("article").filter({ hasText: TITLE });
const reaction = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
const comment = (page: Page, text: string) => card(page).getByRole("listitem").filter({ hasText: text });

async function postComment(page: Page, text: string) {
  await card(page).getByRole("button", { name: "Comment", exact: true }).click();
  await card(page).getByRole("textbox", { name: "Add a comment" }).fill(text);
  await card(page).getByRole("button", { name: "Post comment" }).click();
  await expect(comment(page, text)).toHaveCount(1);
}

test.describe("a member of the group, at 390 wide", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("reacts with one from the row and with one from the full list, and comments", async ({ page }) => {
    await page.goto(PAGE);
    await reaction(page, "React with 👍").click();
    await expect(reaction(page, "👍 1, remove your reaction")).toHaveAttribute("aria-pressed", "true");

    await reaction(page, "React with another emoji").click();
    const picker = page.getByRole("dialog", { name: "React with an emoji" });
    await picker.getByRole("searchbox", { name: "Search emoji" }).fill("party popper");
    await picker.getByRole("gridcell", { name: "party popper" }).click();
    await expect(reaction(page, "🎉 1, remove your reaction")).toBeVisible();
    await expect(card(page).getByRole("button", { name: "2 reactions" })).toBeVisible();

    await postComment(page, ISAAC_TEXT);
    await expect(comment(page, ISAAC_TEXT).getByText("You", { exact: true })).toBeVisible();

    await page.reload();
    await expect(reaction(page, "👍 1, remove your reaction")).toBeVisible();
    await expect(comment(page, ISAAC_TEXT).getByText(PERSONAS.oneGroup.name)).toBeVisible();
  });
});

test.describe("another member of the group, at 1280 wide", () => {
  test.use({ persona: "twoGroups", viewport: DESKTOP });

  test("sees the count and who reacted, adds theirs, and edits only their own comment", async ({ page }) => {
    await page.goto(PAGE);
    await reaction(page, "👍 1, add your reaction").click();
    await expect(reaction(page, "👍 2, remove your reaction")).toHaveAttribute("aria-pressed", "true");

    await card(page).getByRole("button", { name: "3 reactions" }).click();
    const who = page.getByRole("dialog", { name: "Reactions" });
    await expect(who.getByText(`${PERSONAS.oneGroup.name}, You`)).toBeVisible();
    await page.keyboard.press("Escape");

    await expect(comment(page, ISAAC_TEXT).getByText(PERSONAS.oneGroup.name)).toBeVisible();
    await expect(comment(page, ISAAC_TEXT).getByRole("button", { name: "Edit" })).toHaveCount(0);
    await expect(comment(page, ISAAC_TEXT).getByRole("button", { name: "Delete" })).toHaveCount(0);
    await expect(comment(page, ISAAC_TEXT).getByRole("button", { name: "More actions" })).toHaveCount(1);

    await postComment(page, LEO_TEXT);
    await comment(page, LEO_TEXT).getByRole("button", { name: "Edit" }).click();
    await card(page).getByRole("textbox", { name: "Edit your comment" }).fill(LEO_EDITED);
    await card(page).getByRole("button", { name: "Save comment" }).click();
    await expect(comment(page, LEO_EDITED).getByText("Edited")).toBeVisible();

    await page.reload();
    await expect(comment(page, LEO_EDITED)).toHaveCount(1);
    await expect(reaction(page, "👍 2, remove your reaction")).toBeVisible();
  });
});

test.describe("a member of another group", () => {
  test.use({ persona: "leadsC" });

  test("sees no reactions or comments on the announcement", async ({ page }) => {
    // Control: their own group's page opens, so the 404 below is the boundary and not a broken session.
    expect((await page.goto(`/g/${GROUP_C}/announcements`))?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Announcements", level: 1 })).toBeVisible();

    expect((await page.goto(PAGE))?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByText(ISAAC_TEXT)).toHaveCount(0);
    await expect(page.getByText(LEO_EDITED)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /reaction/ })).toHaveCount(0);
    await expect(page.getByText(TITLE)).toHaveCount(0);
  });
});

test.describe("the group's leader", () => {
  test.use({ persona: "leadsB" });

  test("deletes a member's comment, and cannot edit it", async ({ page }) => {
    await page.goto(PAGE);
    await expect(comment(page, ISAAC_TEXT).getByRole("button", { name: "Edit" })).toHaveCount(0);
    await comment(page, ISAAC_TEXT).getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete comment" }).click();
    await expect(comment(page, ISAAC_TEXT)).toHaveCount(0);

    await page.reload();
    await expect(comment(page, ISAAC_TEXT)).toHaveCount(0);
    await expect(comment(page, LEO_EDITED)).toHaveCount(1);
  });
});

test.describe("the first member again", () => {
  test.use({ persona: "oneGroup" });

  test("takes their reaction back, and the count drops", async ({ page }) => {
    await page.goto(PAGE);
    await reaction(page, "👍 2, remove your reaction").click();
    await expect(reaction(page, "👍 1, add your reaction")).toHaveAttribute("aria-pressed", "false");

    await page.reload();
    await expect(reaction(page, "👍 1, add your reaction")).toBeVisible();
  });
});
