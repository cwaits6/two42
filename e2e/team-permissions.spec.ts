import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// What a member gets from a team that gives permissions. The seed has no such
// team, so both hooks build a Group B team that gives Manage members, with
// nobody on it, through the stack's own Postgres container, and the afterAll
// deletes it. The group's leader then adds and removes Isaac in the app, and
// Isaac's own pages are checked before, between and after. Tests run in order.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = "supabase_db_small-group-hub";
const TEAM_ID = "b0000000-0000-0000-0000-0000000000e9";
const TEAM_NAME = "Welcome";
const MEMBER = PERSONAS.oneGroup.name;

// Deleting the team leaves its role_changes rows behind with no team, so they
// go too: the ones it still owns, then the ones the delete itself writes.
const DROP_SQL = `
  do $$
  declare _from timestamptz := clock_timestamp();
  begin
    delete from public.role_changes where team_id = '${TEAM_ID}';
    delete from public.teams where id = '${TEAM_ID}';
    delete from public.role_changes
      where group_id = '${GROUP_B}' and team_id is null and team_name = '${TEAM_NAME}' and created_at >= _from;
  end $$;
`;

const SETUP_SQL = `
  ${DROP_SQL}
  insert into public.teams (id, org_id, group_id, name)
    select '${TEAM_ID}', g.org_id, g.id, '${TEAM_NAME}' from public.groups g where g.id = '${GROUP_B}';
  insert into public.team_permissions (org_id, team_id, group_id, permission)
    select t.org_id, t.id, t.group_id, 'members' from public.teams t where t.id = '${TEAM_ID}';
`;

function runSql(sql: string) {
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-c", sql],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

test.beforeAll(() => runSql(SETUP_SQL));
test.afterAll(() => runSql(DROP_SQL));

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });
const settingsNav = (page: Page) => page.getByRole("navigation", { name: "Group settings navigation" });
const permissionRow = (page: Page) => page.getByRole("listitem").filter({ hasText: MEMBER });

async function expectNoGroupSettings(page: Page) {
  await page.goto(`/g/${GROUP_B}/dashboard`);
  await expect(mainNav(page).getByRole("link", { name: "Home" }).first()).toBeVisible();
  await expect(mainNav(page).getByRole("link", { name: "Group settings" })).toHaveCount(0);
  await page.goto(`/g/${GROUP_B}/settings`);
  await expect(page).toHaveURL(new RegExp(`/g/${GROUP_B}/dashboard$`));
}

async function openRoster(page: Page) {
  await page.goto(`/g/${GROUP_B}/settings/teams`);
  await page.getByRole("button", { name: `Members of ${TEAM_NAME}` }).click();
  return page.getByRole("dialog");
}

test.describe("before joining the team", () => {
  test.use({ persona: "oneGroup" });

  test("a member with no permissions has no Group settings", async ({ page }) => {
    await expectNoGroupSettings(page);
  });
});

test.describe("the group's leader", () => {
  test.use({ persona: "leadsB" });

  test("sees what the team gives, adds the member, and sees where their permission comes from", async ({ page }) => {
    const roster = await openRoster(page);
    await expect(page.getByText("Members get: Members")).toBeVisible();
    await roster.getByRole("button", { name: "Add to team" }).click();
    await roster.getByRole("button", { name: `Add ${MEMBER} to ${TEAM_NAME}` }).click();
    await roster.getByRole("button", { name: "Back to members" }).click();
    await expect(roster.getByRole("button", { name: `Remove ${MEMBER} from ${TEAM_NAME}` })).toBeVisible();

    await page.goto(`/g/${GROUP_B}/settings/permissions`);
    await expect(permissionRow(page)).toContainText(`Members (from ${TEAM_NAME} team)`);
  });
});

test.describe("while on the team", () => {
  test.use({ persona: "oneGroup" });

  test("the member opens the Group settings sections the team's permission covers", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/settings`);
    await expect(page).toHaveURL(new RegExp(`/g/${GROUP_B}/settings/requests$`));
    await expect(settingsNav(page).getByRole("link")).toHaveText([
      "Back to Group B",
      "Requests",
      "Invite links",
      "Labels",
    ]);
  });
});

test.describe("the group's leader, again", () => {
  test.use({ persona: "leadsB" });

  test("removes the member from the team, and their row goes", async ({ page }) => {
    const roster = await openRoster(page);
    await roster.getByRole("button", { name: `Remove ${MEMBER} from ${TEAM_NAME}` }).click();
    await expect(roster.getByRole("button", { name: `Remove ${MEMBER} from ${TEAM_NAME}` })).toHaveCount(0);

    await page.goto(`/g/${GROUP_B}/settings/permissions`);
    await expect(page.getByRole("heading", { name: "People with permissions" })).toBeVisible();
    await expect(permissionRow(page)).toHaveCount(0);
  });
});

test.describe("after leaving the team", () => {
  test.use({ persona: "oneGroup" });

  test("the member has no Group settings again", async ({ page }) => {
    await expectNoGroupSettings(page);
  });
});
