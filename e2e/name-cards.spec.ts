import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, GROUP_C, PERSONAS } from "./fixtures/personas";

// Chloe hides her details for this file; the hooks list her again.
const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const { spouse: chloe, oneGroup: isaac, twoGroups: leo, leadsC: amelia } = PERSONAS;
const setHidden = (hidden: boolean) =>
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q",
      "-c", `update public.profiles set is_unlisted = ${hidden} where id = 'a0000000-0000-0000-0000-000000000112';`],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
const HIDDEN_LINE = "Includes people who hide their details from the directory, with only their name and photo.";

test.beforeAll(() => setHidden(true));
test.afterAll(() => setHidden(false));

// The dialog would hold the page; what it would print stays on the page, unshown, until it closes.
test.beforeEach(({ page }) => page.addInitScript(() => void (window.print = () => {})));

async function openPrint(page: Page) {
  await page.goto(`/g/${GROUP_B}/directory`);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Print" }).click();
  await expect(page.getByRole("checkbox", { name: "Group B" })).toBeChecked();
}

/** What would print, and the answer it was made from. */
async function print(page: Page, format: "name-cards" | "contact-list") {
  const answered = page.waitForResponse((r) => r.url().includes(`/${format}?`));
  await page.getByRole("button", { name: "Print", exact: true }).click();
  const response = await answered;
  expect(response.status()).toBe(200);
  const body = await response.text();
  await expect(page.locator("body > .print-root")).toBeAttached();
  return { body, printed: (await page.locator("body > .print-root").textContent()) ?? "" };
}

test.describe("a member of one group", () => {
  test.use({ persona: "oneGroup" });

  test("gets a card for someone hidden, with her name and nothing else of her", async ({ page }) => {
    await openPrint(page);
    await expect(page.getByRole("checkbox")).toHaveCount(1);
    await page.getByRole("radio", { name: "Name cards" }).check();
    await expect(page.getByText(HIDDEN_LINE)).toBeVisible();

    const { body, printed } = await print(page, "name-cards");
    expect(printed).toContain(chloe.name);
    expect(printed).toContain(isaac.name);
    expect(printed).not.toContain("Group B");
    expect(printed).not.toContain(amelia.name);

    const { cards } = JSON.parse(body) as { cards: { name: string }[] };
    expect(cards.filter((c) => c.name === chloe.name)).toEqual([{ name: chloe.name, initials: "CM", photo: null, groups: [] }]);
    for (const card of cards) expect(Object.keys(card).sort()).toEqual(["groups", "initials", "name", "photo"]);
    expect(body).not.toMatch(/@|555|unlisted|hidden|a0000000/i);
  });

  test("gets a contact list of the same group without her", async ({ page }) => {
    await openPrint(page);
    await expect(page.getByRole("radio", { name: "Contact list" })).toBeChecked();
    await expect(page.getByText(HIDDEN_LINE)).toHaveCount(0);
    const { body, printed } = await print(page, "contact-list");
    expect(printed).toContain(isaac.name);
    expect(printed + body).not.toContain("Chloe");
  });

  test("is refused a group they are not in", async ({ page }) => {
    for (const [path, status] of [
      [`/api/groups/${GROUP_B}/name-cards?groups=${GROUP_B},${GROUP_C}`, 409],
      [`/api/groups/${GROUP_B}/name-cards?groups=${GROUP_C}`, 409],
      [`/api/groups/${GROUP_C}/name-cards?groups=${GROUP_C}`, 404],
    ] as const) {
      const response = await page.request.get(path);
      expect(response.status()).toBe(status);
      expect(await response.text()).not.toMatch(/Demoski|Mockingham|Seedly|Group C/);
    }
  });
});

test.describe("a member of two groups", () => {
  test.use({ persona: "twoGroups" });

  test("gets one card for each person, with the chosen groups they are in", async ({ page }) => {
    await openPrint(page);
    await page.getByRole("radio", { name: "Name cards" }).check();
    await page.getByRole("checkbox", { name: "Group C" }).check();
    const { cards } = JSON.parse((await print(page, "name-cards")).body) as { cards: { name: string; groups: string[] }[] };
    const groupsOf = (name: string) => cards.filter((c) => c.name === name).map((c) => c.groups);
    expect(groupsOf(leo.name)).toEqual([["Group B", "Group C"]]);
    // Chloe is in Group A too, which Leo is not in.
    expect(groupsOf(chloe.name)).toEqual([["Group B"]]);
    expect(groupsOf(amelia.name)).toEqual([["Group C"]]);
  });
});
