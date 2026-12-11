import { execFileSync } from "node:child_process";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// The select mutates the org row every other spec reads, and redeeming the
// link leaves an access request, so the hooks put the setting back to the
// seed default (Join right away), revoke the link and delete the visitor's
// rows whatever happens between. Nothing in the UI deletes an access request,
// so the restore goes through the stack's own Postgres container: the name
// `supabase start` gives it from config.toml's project_id.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = "supabase_db_small-group-hub";
const VISITOR = { name: "Avery Askfirst", email: "avery.askfirst@example.test" };

type PolicyLabel = "Join right away" | "Ask a church admin first";

const SAVED_TOAST: Record<PolicyLabel, string> = {
  "Join right away": "People who open an invite link now join right away.",
  "Ask a church admin first": "People who open an invite link now wait for a church admin.",
};

// Scoped to the admin's own church and to the visitor's address: the stack
// is shared, and other specs hold links and requests of their own.
const RESTORE_SQL = `
  update public.organizations o set invite_link_policy = 'join'
    from public.profiles p
    where p.org_id = o.id and p.email = '${PERSONAS.admin.email}';
  update public.group_invites i set revoked_at = now()
    from public.group_invite_uses u
    where u.invite_id = i.id and u.email = '${VISITOR.email}' and i.revoked_at is null;
  delete from public.group_invite_uses where email = '${VISITOR.email}';
  delete from public.access_requests where email = '${VISITOR.email}';
`;

function restoreSeed() {
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-c", RESTORE_SQL],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

let admin: { context: BrowserContext; page: Page };
let groupAId: string;
let inviteUrl: string | null = null;

async function setPolicy(page: Page, label: PolicyLabel) {
  await page.goto("/admin/settings");
  const control = page.getByRole("combobox", { name: "Invite links" });
  await expect(control).toBeVisible();
  if ((await control.innerText()).trim() === label) return;
  await control.click();
  await page.getByRole("option", { name: label }).click();
  await expect(page.getByText(SAVED_TOAST[label])).toBeVisible();
  await expect(control).toContainText(label);
}

// A link nobody redeemed has no use row for the restore to find it by.
async function revokeCreatedLink() {
  if (!inviteUrl) return;
  await admin.page.goto(`/g/${groupAId}/settings/invites`);
  await expect(admin.page.getByText("Loading invite links")).toHaveCount(0);
  const revokeButton = admin.page
    .getByRole("listitem")
    .filter({ hasText: inviteUrl })
    .getByRole("button", { name: "Revoke link" });
  if ((await revokeButton.count()) === 0) return;
  await revokeButton.click();
  await admin.page.getByRole("dialog").getByRole("button", { name: "Revoke link" }).click();
  await expect(admin.page.getByText("Link revoked.")).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  restoreSeed();
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error("baseURL is not configured");
  admin = await openAs(browser, baseURL, "admin");
  // Group A has no fixed id: reach it through the switcher and read the id off the URL.
  await admin.page.goto(`/g/${GROUP_B}/dashboard`);
  await admin.page.getByRole("button", { name: "Switch group. Current group: Group B" }).click();
  await admin.page.getByRole("menuitem").filter({ hasText: "Group A" }).click();
  await admin.page.waitForURL(
    (url) => /^\/g\/[0-9a-f-]{36}\//.test(url.pathname) && !url.pathname.includes(GROUP_B),
  );
  groupAId = new URL(admin.page.url()).pathname.split("/")[2];
});

test.afterAll(async () => {
  try {
    if (admin) await revokeCreatedLink();
  } finally {
    restoreSeed();
    await admin?.context.close();
  }
});

test("with Ask a church admin first, someone who opens an invite link waits in Requests and is not added", async ({
  browser,
}) => {
  const baseURL = test.info().project.use.baseURL!;

  await setPolicy(admin.page, "Ask a church admin first");

  await admin.page.goto(`/g/${groupAId}/settings/invites`);
  await admin.page.getByRole("button", { name: "Add link" }).click();
  await admin.page.getByRole("dialog").getByRole("button", { name: "Add link" }).click();
  await expect(admin.page.getByText("Link added.")).toBeVisible();
  const firstLink = admin.page.locator("section", { hasText: "Active links" }).getByRole("listitem").first();
  inviteUrl = (await firstLink.locator("p.font-mono").innerText()).trim();
  expect(inviteUrl).toMatch(/\/join\/[0-9a-f-]{36}$/);

  // The visitor is told the request waits, not that an email is on its way.
  const anonymous = await browser.newContext({ baseURL });
  try {
    const page = await anonymous.newPage();
    await page.goto(new URL(inviteUrl).pathname);
    await page.getByLabel("Name").fill(VISITOR.name);
    await page.getByLabel("Email").fill(VISITOR.email);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Request sent")).toBeVisible();
    await expect(
      page.getByText(`A church admin will review your request to join Group A. When they approve it, we'll email ${VISITOR.email} a link to set up your account.`),
    ).toBeVisible();
    await expect(page.getByText("Check your email")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send again" })).toHaveCount(0);
  } finally {
    await anonymous.close();
  }

  // The church admin has the request, naming the group the link is for.
  await admin.page.goto("/admin/requests");
  const request = admin.page
    .getByRole("region", { name: "Access requests" })
    .locator("[data-slot=card]")
    .filter({ hasText: VISITOR.name });
  await expect(request).toHaveCount(1);
  await expect(request).toContainText(VISITOR.email);
  await expect(request).toContainText("Asked to join Group A through an invite link.");
  await expect(request.getByRole("button", { name: "Approve" })).toBeVisible();

  // And the person is in neither the church nor the group.
  await admin.page.goto("/admin/members");
  await expect(admin.page.getByText(PERSONAS.oneGroup.name).first()).toBeVisible();
  await expect(admin.page.getByText(VISITOR.name)).toHaveCount(0);
  await admin.page.goto(`/g/${groupAId}/directory`);
  await expect(admin.page.getByText(PERSONAS.householdPrimary.name).first()).toBeVisible();
  await expect(admin.page.getByText(VISITOR.name)).toHaveCount(0);
});
