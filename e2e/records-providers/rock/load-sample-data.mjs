// Loads Rock's own sample data, the way a person does under Power Tools ›
// Sample Data: signs in as the administrator the installer created, opens the
// page that holds the sample data block, and presses its button. It runs
// before the seed, so the sample people are background and the fixtures come
// after them. The logins field is left empty, so no sample login is created.
//
// Reads ROCK_PROOF_URL, ROCK_PROOF_API_KEY (to find the page) and
// ROCK_PROOF_ADMIN_PASSWORD.
import { chromium } from "@playwright/test";
import { ROCK_GUIDS } from "./fixtures.mjs";
import { anyOf, assertLoopback, createRockClient, odataGuid, requiredEnv } from "./rock-rest.mjs";

const STEP_TIMEOUT_MS = 5 * 60_000;
const LOAD_TIMEOUT_MS = 40 * 60_000;
const POLL_MS = 15_000;

const siteUrl = requiredEnv("ROCK_PROOF_URL");
const adminPassword = requiredEnv("ROCK_PROOF_ADMIN_PASSWORD");
assertLoopback(siteUrl);

async function sampleDataPageId() {
  const rock = createRockClient({ baseUrl: siteUrl, key: requiredEnv("ROCK_PROOF_API_KEY") });
  const types = await rock.list("api/BlockTypes", {
    $filter: anyOf("Guid", ROCK_GUIDS.sampleDataBlockTypes, odataGuid),
    $select: "Id",
  });
  if (!types.length) throw new Error("This Rock has no sample data block type.");
  const blocks = await rock.list("api/Blocks", {
    $filter: `(${anyOf("BlockTypeId", types.map((t) => t.Id))}) and PageId ne null`,
    $select: "PageId",
    $top: "1",
  });
  if (!blocks.length) throw new Error("No page holds the sample data block.");
  return blocks[0].PageId;
}

const visibleText = async (page, selector) =>
  (await page.locator(selector).filter({ visible: true }).allInnerTexts()).join("\n").replace(/\s+/g, " ").trim();

async function signIn(page, pageId) {
  await page.goto(new URL(`page/${pageId}`, siteUrl).href);
  const password = page.locator('input[type="password"]').filter({ visible: true }).first();
  await password.waitFor();
  await page.locator('input[type="text"]').filter({ visible: true }).first().fill("rockadmin");
  await password.fill(adminPassword);
  await password.press("Enter");
  await page.getByText("Load Sample Data", { exact: true }).waitFor();
}

async function load(page) {
  const button = page.getByText("Load Sample Data", { exact: true });
  // The block starts its live connection after it renders, and refuses the
  // press until that is up, so press again until the button gives way to the
  // import. It comes back if the import fails, and is not pressed again then.
  const deadline = Date.now() + LOAD_TIMEOUT_MS;
  let said = "";
  let started = false;
  while (true) {
    if (!started) {
      if (await button.isVisible().catch(() => false)) await button.click().catch(() => {});
      else started = true;
    }
    await page.waitForTimeout(POLL_MS);
    if (await page.locator(".alert-success").filter({ hasText: "data is in your database" }).count()) return;
    const problem = await visibleText(page, ".alert-danger");
    if (problem && !/real-time connection/i.test(problem)) throw new Error(`Rock could not load its sample data: ${problem.slice(0, 600)}`);
    const progress = await visibleText(page, ".alert-info");
    if (progress && progress !== said) {
      said = progress;
      console.log(`sample data: ${progress.slice(0, 200)}`);
    }
    if (Date.now() > deadline) throw new Error(`The sample data did not load within ${LOAD_TIMEOUT_MS / 60_000} minutes.`);
  }
}

const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  await signIn(page, await sampleDataPageId());
  await load(page);
  console.log("Rock's sample data is loaded.");
} finally {
  await browser.close();
}
