import { execFileSync } from "node:child_process";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// Redeeming the link leaves an access request and a use row, and nothing in
// the UI deletes either, so the hooks delete the link and the visitor's rows
// through the stack's own Postgres container whatever happens between. The
// link is deleted rather than revoked: a gated link left in the shared stack
// would be found by every later run.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = "supabase_db_small-group-hub";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VISITOR = { name: "Quinn Askleader", email: "quinn.askleader@example.test" };

// Read off the insert's own response, so teardown deletes this test's link
// alone; when unset, the test never created one and no link is deleted.
let createdId: string | undefined;

function restoreSeed({ deleteLink }: { deleteLink: boolean }) {
  const visitorRows = `
    delete from public.group_invite_uses where email = '${VISITOR.email}';
    delete from public.access_requests where email = '${VISITOR.email}';
  `;
  const link = createdId && UUID.test(createdId)
    ? `delete from public.group_invites where id = '${createdId}';`
    : "";
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-c", deleteLink ? visitorRows + link : visitorRows],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

let admin: { context: BrowserContext; page: Page };
let groupAId: string;

test.beforeAll(async ({ browser }) => {
  restoreSeed({ deleteLink: false });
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
    restoreSeed({ deleteLink: true });
  } finally {
    await admin?.context.close();
  }
});

test("a link that asks first admits nobody, and the request waits in the group's Requests", async ({ browser }) => {
  const baseURL = test.info().project.use.baseURL!;

  await admin.page.goto(`/g/${groupAId}/settings/invites`);
  await admin.page.getByRole("button", { name: "Add link" }).click();
  const dialog = admin.page.getByRole("dialog");
  await dialog.getByRole("switch", { name: "Ask before letting people in" }).click();
  const inserted = admin.page.waitForResponse(
    (res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/rest/v1/group_invites",
  );
  await dialog.getByRole("button", { name: "Add link" }).click();
  const insertedRow = (await (await inserted).json()) as { id: string; token: string } | { id: string; token: string }[];
  const created = Array.isArray(insertedRow) ? insertedRow[0] : insertedRow;
  createdId = created.id;
  await expect(admin.page.getByText("Link added.")).toBeVisible();
  const firstLink = admin.page.locator("section", { hasText: "Active links" }).getByRole("listitem").first();
  await expect(firstLink).toContainText("Asks before letting people in");
  const inviteUrl = (await firstLink.locator("p.font-mono").innerText()).trim();
  expect(inviteUrl).toMatch(/\/join\/[0-9a-f-]{36}$/);
  expect(inviteUrl.split("/").pop()).toBe(created.token);

  const anonymous = await browser.newContext({ baseURL });
  try {
    const page = await anonymous.newPage();
    await page.goto(new URL(inviteUrl).pathname);
    await expect(page.getByRole("heading", { name: "Ask to join Group A" })).toBeVisible();
    await page.getByLabel("Name").fill(VISITOR.name);
    await page.getByLabel("Email").fill(VISITOR.email);
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Request sent")).toBeVisible();
    await expect(
      page.getByText(`Your request was sent to the leaders of Group A. You'll get an email at ${VISITOR.email} when they let you in.`),
    ).toBeVisible();
    await expect(page.getByText("Check your email")).toHaveCount(0);
  } finally {
    await anonymous.close();
  }

  // The group's Requests has them, tagged as new to two42.
  await admin.page.goto(`/g/${groupAId}/settings/requests`);
  const request = admin.page.locator("[data-slot=card]").filter({ hasText: VISITOR.name });
  await expect(request).toHaveCount(1);
  await expect(request).toContainText("New to two42");
  await expect(request).toContainText(VISITOR.email);
  await expect(request).toContainText("· from an invite link");
  await expect(admin.page.getByText("Approving someone new to two42 emails them a link to set up their account. If your church asks a church admin first, their request goes to a church admin instead.")).toBeVisible();

  // A church admin is not asked under Join right away.
  await admin.page.goto("/admin/requests");
  await expect(admin.page.getByRole("heading", { name: "Requests" }).first()).toBeVisible();
  await expect(admin.page.getByText(VISITOR.name)).toHaveCount(0);

  // And the person is in neither the church nor the group.
  await admin.page.goto(`/g/${groupAId}/directory`);
  await expect(admin.page.getByText(PERSONAS.householdPrimary.name).first()).toBeVisible();
  await expect(admin.page.getByText(VISITOR.name)).toHaveCount(0);
});
