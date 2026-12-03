// Drives Rock's web installer (Start.aspx, then Install.aspx) from a browser,
// the same way a person would, and waits for Complete.aspx. The installer
// fetches the latest Rock release itself; it has no way to choose another.
//
// Reads ROCK_PROOF_URL (the empty IIS site holding Start.aspx), the SQL
// login and database from ROCK_PROOF_SQL_* and ROCK_PROOF_DATABASE, and
// ROCK_PROOF_ADMIN_PASSWORD.
import { chromium } from "@playwright/test";

const STEP_TIMEOUT_MS = 5 * 60_000;
const INSTALL_TIMEOUT_MS = 45 * 60_000;
const POLL_MS = 10_000;

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

const siteUrl = required("ROCK_PROOF_URL");
const sqlServer = required("ROCK_PROOF_SQL_SERVER");
const sqlUser = required("ROCK_PROOF_SQL_USER");
const sqlPassword = required("ROCK_PROOF_SQL_PASSWORD");
const database = required("ROCK_PROOF_DATABASE");
const adminPassword = required("ROCK_PROOF_ADMIN_PASSWORD");

async function textOf(page, selector) {
  const locator = page.locator(selector);
  return (await locator.count()) ? (await locator.first().innerText()).trim() : "";
}

async function showPanel(page, panel) {
  await page.locator(panel).waitFor({ state: "visible" });
}

async function runWizard(page) {
  await page.goto(new URL("Start.aspx", siteUrl).href);
  // Start.aspx downloads the installer pages and redirects; when the server
  // fails one of its checks it stays put and lists what failed.
  try {
    await page.waitForURL(/Install\.aspx/i);
  } catch (error) {
    throw new Error(`Start.aspx did not redirect:\n${await textOf(page, "#content")}`, { cause: error });
  }

  await page.click("#btnWelcomeNext");
  await showPanel(page, "#pnlDatabaseConfig");
  await page.fill("#txtServerName", sqlServer);
  await page.fill("#txtDatabaseName", database);
  await page.fill("#txtUsername", sqlUser);
  await page.fill("#txtPassword", sqlPassword);
  await page.click("#btnDatabaseConfigNext");

  await page
    .locator("#btnEnvChecksNext, #btnEnvChecksRetry, #dbMessages .alert")
    .filter({ visible: true })
    .first()
    .waitFor();
  if (!(await page.locator("#btnEnvChecksNext").isVisible())) {
    const details = [await textOf(page, "#dbMessages"), await textOf(page, "#envTestResults")].filter(Boolean);
    throw new Error(`The installer's environment checks failed:\n${details.join("\n")}`);
  }
  console.log(await textOf(page, "#envTestResults"));
  await page.click("#btnEnvChecksNext");

  await showPanel(page, "#pnlAdminUser");
  await page.fill("#txtAdminUsername", "rockadmin");
  await page.fill("#txtAdminPassword", adminPassword);
  await page.fill("#txtAdminPasswordConfirm", adminPassword);
  await page.click("#btnAdminUserNext");

  // The installer's address check needs a dotted host, so it refuses
  // localhost and accepts 127.0.0.1.
  await showPanel(page, "#pnlHostingConfig");
  await page.fill("#txtInternalAddress", siteUrl);
  await page.fill("#txtPublicAddress", siteUrl);
  await page.click("#btnHostingConfigNext");

  await showPanel(page, "#pnlOrgInfo");
  await page.fill("#txtOrgName", "Runner Proof Church");
  await page.fill("#txtOrgEmail", "rock-proof@example.org");
  await page.fill("#txtOrgPhone", "(555) 555-0100");
  await page.click("#btnOrgInfoNext");
  await showPanel(page, "#pnlInstallWatch");
}

// Echoes the installer's own console into the job log as it grows, so a
// failed run shows how far the install got.
async function waitForInstall(page) {
  const deadline = Date.now() + INSTALL_TIMEOUT_MS;
  let printed = 0;
  while (!/Complete\.aspx/i.test(page.url())) {
    if (Date.now() > deadline) {
      throw new Error(`The install did not finish within ${INSTALL_TIMEOUT_MS / 60_000} minutes.`);
    }
    try {
      const lines = await page.locator("#console ol li").allInnerTexts();
      for (const line of lines.slice(printed)) console.log(`installer: ${line}`);
      printed = lines.length;
      const error = await textOf(page, "#error-message");
      if (error) throw new Error(`The installer reported an error: ${error}`);
    } catch (error) {
      // A read that races the redirect to Complete.aspx loses its page; the
      // loop condition then sees the new address.
      if (/Complete\.aspx/i.test(page.url())) break;
      throw error;
    }
    await page.waitForURL(/Complete\.aspx/i, { timeout: POLL_MS }).catch(() => {});
  }

  await page.waitForLoadState();
  if (!(await page.locator("#pnlSuccess").isVisible())) {
    throw new Error(`Complete.aspx reported a problem:\n${await textOf(page, "#content")}`);
  }
}

const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  await runWizard(page);
  await waitForInstall(page);
  console.log("The Rock installer finished.");
} finally {
  await browser.close();
}
