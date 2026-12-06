import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// The seed has no Group B team and nobody without an account, so the hooks
// build a team with Leo as its lead and Henry, Chloe and Nora on it. Nora has
// no account. Isaac is in the group and not on the team. Wren Ashby is the
// person Zoe adds with Add someone new; nobody by that name is in the seed.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = "supabase_db_small-group-hub";
const TEAM_ID = "b0000000-0000-0000-0000-0000000000e7";
const NORA_ID = "b0000000-0000-0000-0000-0000000000e8";
const WINDOW_WEEKS = 8;
const TEAM_PATH = `/g/${GROUP_B}/serving/${TEAM_ID}`;
const { householdPrimary, spouse, oneGroup, twoGroups, leadsB } = PERSONAS;

const NEW_PERSON = { first: "Wren", last: "Ashby" };

const DROP_SQL = `
  delete from public.teams where id = '${TEAM_ID}';
  delete from auth.users where id in (
    select p.id from public.profiles p
    join public.group_members gm on gm.profile_id = p.id
    where gm.group_id = '${GROUP_B}' and not p.has_login
      and p.first_name = '${NEW_PERSON.first}' and p.last_name = '${NEW_PERSON.last}'
  );
  delete from public.member_without_account_adds where id = '${NORA_ID}';
  delete from auth.users where id = '${NORA_ID}';
`;

// The add row is what admits Nora's auth user and makes her profile and her
// place in the group, the way the app adds her.
const SETUP_SQL = `
  ${DROP_SQL}
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    select '${NORA_ID}', g.org_id, g.id, 'Nora', 'Nolan', p.id
    from public.groups g
    join public.profiles p on p.org_id = g.org_id and p.email = '${leadsB.email}'
    where g.id = '${GROUP_B}';
  insert into auth.users (id, email) values ('${NORA_ID}', 'no-login-${NORA_ID}@no-login.invalid');
  insert into public.teams (id, org_id, group_id, name, is_serving_role)
    select '${TEAM_ID}', g.org_id, g.id, 'Welcome desk', true
    from public.groups g where g.id = '${GROUP_B}';
  insert into public.serving_team_settings (org_id, team_id, enabled, window_weeks)
    select t.org_id, t.id, true, ${WINDOW_WEEKS} from public.teams t where t.id = '${TEAM_ID}';
  insert into public.team_members (org_id, team_id, profile_id, is_leader)
    select t.org_id, t.id, p.id, p.email is not distinct from '${twoGroups.email}'
    from public.teams t
    join public.profiles p on p.org_id = t.org_id
    where t.id = '${TEAM_ID}'
      and (p.id = '${NORA_ID}'
        or p.email in ('${householdPrimary.email}', '${spouse.email}', '${twoGroups.email}'));
`;

const CLEAR_DATES_SQL = `delete from public.serving_signups where team_id = '${TEAM_ID}';`;

function runSql(sql: string) {
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-c", sql],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

test.beforeAll(() => runSql(SETUP_SQL));
test.beforeEach(() => runSql(CLEAR_DATES_SQL));
test.afterAll(() => runSql(DROP_SQL));

const openDates = (page: Page) => page.getByRole("button", { name: /^Sign up for / });
const addSomeone = (page: Page) => page.getByRole("button", { name: /^Add someone to / });
const changeWho = (page: Page) => page.getByRole("button", { name: /^Change who is serving on / });
const picker = (page: Page) => page.getByRole("dialog").getByRole("radiogroup", { name: "Who's serving?" });

for (const [who, persona] of [["team lead", "twoGroups"], ["group leader", "leadsB"]] as const) {
  test.describe(`the ${who}`, () => {
    test.use({ persona });

    test("sees Add someone on every open date, and only the team's members to pick from", async ({ page }) => {
      await page.goto(TEAM_PATH);
      await expect(addSomeone(page)).toHaveCount(WINDOW_WEEKS);

      await addSomeone(page).first().click();
      await expect(picker(page).getByRole("radio")).toHaveCount(4);
      for (const name of [householdPrimary.name, spouse.name, twoGroups.name]) {
        await expect(picker(page).getByRole("radio", { name })).toBeVisible();
      }
      await expect(picker(page).getByRole("radio", { name: /^Nora Nolan/ })).toBeVisible();
      await expect(picker(page).getByText("No account")).toHaveCount(1);
      await expect(picker(page).getByRole("radio", { name: oneGroup.name })).toHaveCount(0);
    });
  });
}

test.describe("the team lead filling a date", () => {
  test.use({ persona: "twoGroups" });

  test("puts a member without an account on it, and can change it", async ({ page }) => {
    await page.goto(TEAM_PATH);
    await addSomeone(page).first().click();
    await picker(page).getByRole("radio", { name: /^Nora Nolan/ }).check();
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/^Nora Nolan is serving on /)).toBeVisible();

    await page.reload();
    await expect(addSomeone(page)).toHaveCount(WINDOW_WEEKS - 1);
    await expect(openDates(page)).toHaveCount(WINDOW_WEEKS - 1);
    await expect(changeWho(page)).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Remove Nora Nolan from .*\d/ })).toHaveCount(1);
  });
});

test.describe("a member on the team", () => {
  test.use({ persona: "householdPrimary" });

  test("sees no Add someone or Change, and the API refuses them", async ({ page }) => {
    runSql(`
      insert into public.serving_signups (org_id, team_id, service_date, created_by, assigned_by)
        select n.org_id, '${TEAM_ID}', current_date + 14 - extract(dow from current_date)::int, n.id, l.id
        from public.profiles n
        join public.profiles l on l.org_id = n.org_id and l.email = '${twoGroups.email}'
        where n.id = '${NORA_ID}';
      insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
        select s.org_id, s.id, s.created_by from public.serving_signups s where s.team_id = '${TEAM_ID}';
    `);

    await page.goto(TEAM_PATH);
    await expect(openDates(page)).toHaveCount(WINDOW_WEEKS - 1);
    await expect(addSomeone(page)).toHaveCount(0);
    await expect(changeWho(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Remove Nora Nolan from .*\d/ })).toHaveCount(0);

    const res = await page.request.post("/api/serving/assignments", {
      data: {
        teamId: TEAM_ID,
        serviceDate: await page.evaluate(() => {
          const d = new Date();
          d.setDate(d.getDate() + ((7 - d.getDay()) % 7) + 21);
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        }),
        profileId: NORA_ID,
      },
    });
    expect(res.status()).toBe(403);

    await page.reload();
    await expect(openDates(page)).toHaveCount(WINDOW_WEEKS - 1);
  });
});

test.describe("Add someone new", () => {
  test.describe("for a team lead without Manage members", () => {
    test.use({ persona: "twoGroups" });

    test("is not offered", async ({ page }) => {
      await page.goto(TEAM_PATH);
      await addSomeone(page).first().click();
      await expect(picker(page)).toBeVisible();
      await expect(page.getByRole("dialog").getByRole("button", { name: "Add someone new" })).toHaveCount(0);
    });
  });

  test.describe("for the group leader", () => {
    test.use({ persona: "leadsB" });

    test("adds them to the group and the team and puts them on the date in one save", async ({ page }) => {
      const name = `${NEW_PERSON.first} ${NEW_PERSON.last}`;
      await page.goto(TEAM_PATH);
      await addSomeone(page).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Add someone new" }).click();

      await dialog.getByLabel("First name").fill(NEW_PERSON.first);
      await dialog.getByLabel("Last name").fill(NEW_PERSON.last);
      const invite = dialog.getByRole("checkbox", { name: "Invite them to two42" });
      await expect(invite).toHaveCount(0);
      // Typed and cleared again, so no email is ever saved or sent.
      await dialog.getByLabel("Email").fill("wren@example.test");
      await expect(invite).toBeChecked();
      await dialog.getByLabel("Email").fill("");
      await expect(invite).toHaveCount(0);

      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText(new RegExp(`^${name} is serving on `))).toBeVisible();

      await page.reload();
      await expect(addSomeone(page)).toHaveCount(WINDOW_WEEKS - 1);
      await expect(page.getByRole("button", { name: new RegExp(`^Remove ${name} from .*\\d`) })).toHaveCount(1);
      await addSomeone(page).first().click();
      await expect(picker(page).getByRole("radio", { name: new RegExp(`^${name}`) })).toBeVisible();
    });
  });
});
