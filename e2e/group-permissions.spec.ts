import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// What a member a leader gave one part of the job sees, and who sees a request
// shared with the prayer team. The seed holds no permissions and no prayer team,
// so both hooks give Isaac the members permission (Welcomer) and Henry calendar
// and announcements (Event planner), and make a Group B team with Leo on it
// the group's prayer team, through the stack's own Postgres container. The
// afterAll removes all of it, prayer-team requests first. Tests run in order.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const TEAM_ID = "b0000000-0000-0000-0000-0000000000e6";
const TEAM_NAME = "Care team";
const BODY = "Prayer team check: please pray for my sister's new job.";
const PRAYER_PAGE = `/g/${GROUP_B}/prayer`;

const DROP_SQL = `
  delete from public.prayer_requests where group_id = '${GROUP_B}' and audience = 'prayer_team';
  update public.group_settings set prayer_team_id = null where group_id = '${GROUP_B}';
  delete from public.teams where id = '${TEAM_ID}';
  delete from public.group_member_permissions a using public.profiles p
    where a.group_id = '${GROUP_B}' and p.id = a.profile_id
      and p.email in ('${PERSONAS.oneGroup.email}', '${PERSONAS.householdPrimary.email}');
`;

const SETUP_SQL = `
  ${DROP_SQL}
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    select p.org_id, '${GROUP_B}'::uuid, p.id, a.permission::public.group_permission
    from public.profiles p
    cross join lateral (values ('members')) a (permission)
    where p.email = '${PERSONAS.oneGroup.email}'
    union all
    select p.org_id, '${GROUP_B}'::uuid, p.id, a.permission::public.group_permission
    from public.profiles p
    cross join lateral (values ('calendar'), ('announcements')) a (permission)
    where p.email = '${PERSONAS.householdPrimary.email}';
  insert into public.teams (id, org_id, group_id, name)
    select '${TEAM_ID}', g.org_id, g.id, '${TEAM_NAME}' from public.groups g where g.id = '${GROUP_B}';
  insert into public.team_members (org_id, team_id, profile_id)
    select t.org_id, t.id, p.id from public.teams t
    join public.profiles p on p.org_id = t.org_id and p.email = '${PERSONAS.twoGroups.email}'
    where t.id = '${TEAM_ID}';
  insert into public.group_settings (org_id, group_id, prayer_team_id)
    select g.org_id, g.id, '${TEAM_ID}' from public.groups g where g.id = '${GROUP_B}'
    on conflict (group_id) do update set prayer_team_id = excluded.prayer_team_id;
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
const card = (page: Page) => page.getByRole("article").filter({ hasText: BODY });

test.describe("a member with the members permission", () => {
  test.use({ persona: "oneGroup" });

  test("opens only the Group settings sections it covers", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/settings`);
    await expect(page).toHaveURL(new RegExp(`/g/${GROUP_B}/settings/requests$`));
    await expect(settingsNav(page).getByRole("link")).toHaveText([
      "Back to Group B",
      "Requests",
      "Invite links",
      "Labels",
    ]);

    for (const leaderOnly of ["details", "privacy", "permissions", "teams"]) {
      await page.goto(`/g/${GROUP_B}/settings/${leaderOnly}`);
      await expect(page).toHaveURL(new RegExp(`/g/${GROUP_B}/dashboard$`));
    }
  });
});

test.describe("a member with calendar and announcements", () => {
  test.use({ persona: "householdPrimary" });

  test("adds events and announcements, and has no Group settings", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/announcements`);
    await expect(page.getByRole("button", { name: "Add announcement" }).first()).toBeVisible();
    await expect(mainNav(page).getByRole("link", { name: "Group settings" })).toHaveCount(0);

    await page.goto(`/g/${GROUP_B}/calendar`);
    await expect(page.getByRole("button", { name: "Add event" }).first()).toBeVisible();

    await page.goto(`/g/${GROUP_B}/settings`);
    await expect(page).toHaveURL(new RegExp(`/g/${GROUP_B}/dashboard$`));
  });
});

test.describe("a request shared with the prayer team", () => {
  test.describe("its poster", () => {
    test.use({ persona: "spouse" });

    test("chooses the prayer team, which always shows their name", async ({ page }) => {
      await page.goto(PRAYER_PAGE);
      await page.getByRole("textbox", { name: "Share a request" }).fill(BODY);
      await page.getByRole("group", { name: "Share with" }).getByRole("button", { name: TEAM_NAME }).click();
      const anonymous = page.getByRole("switch", { name: /Share anonymously/ });
      await expect(anonymous).toBeDisabled();
      await expect(anonymous).not.toBeChecked();
      await page.getByRole("button", { name: "Post request" }).click();
      await expect(card(page)).toBeVisible();
      await expect(card(page).getByText(PERSONAS.spouse.name)).toBeVisible();
      await expect(card(page).getByText("Prayer team", { exact: true })).toBeVisible();
    });
  });

  test.describe("a member of the prayer team", () => {
    test.use({ persona: "twoGroups" });

    test("sees it, with the poster's name", async ({ page }) => {
      await page.goto(PRAYER_PAGE);
      await expect(card(page)).toBeVisible();
      await expect(card(page).getByText(PERSONAS.spouse.name)).toBeVisible();
    });
  });

  for (const { persona, who } of [
    { persona: "leadsB", who: "the group's leader, who isn't on the team" },
    { persona: "admin", who: "a church admin in the group" },
    { persona: "oneGroup", who: "another member" },
  ] as const) {
    test.describe(who, () => {
      test.use({ persona });

      test("doesn't see it", async ({ page }) => {
        await page.goto(PRAYER_PAGE);
        await expect(page.getByRole("heading", { name: "Share a request" })).toBeVisible();
        await expect(card(page)).toHaveCount(0);
        await expect(page.getByText(BODY)).toHaveCount(0);
      });
    });
  }
});
