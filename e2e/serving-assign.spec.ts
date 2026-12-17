import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// The seed has no Group B team and nobody without an account, so the hooks
// build a team with Leo as its lead and Henry, Chloe and Nora on it. Henry and
// Chloe are a couple. Nora has no account. Isaac is in the group and not on the
// team. Wren Ashby is the person Zoe adds with Add someone new; nobody by that
// name is in the seed. The last block adds 26 more people without an account,
// so the team has at least 30.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = "supabase_db_small-group-hub";
const TEAM_ID = "b0000000-0000-0000-0000-0000000000e7";
const NORA_ID = "b0000000-0000-0000-0000-0000000000e8";
const WINDOW_WEEKS = 8;
const TEAM_PATH = `/g/${GROUP_B}/serving/${TEAM_ID}`;
const { householdPrimary, spouse, oneGroup, twoGroups, leadsB, leadsC } = PERSONAS;
const COUPLE = "Henry & Chloe Mockingham";
const FILLER_COUNT = 26;
// Ids b0000000-0000-0000-0000-0000000001NN, one per person the long-list block adds.
const FILLER_IDS_SQL = `
  select ('b0000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid as id, n
  from generate_series(1, ${FILLER_COUNT}) as n`;

const NEW_PERSON = { first: "Wren", last: "Ashby" };

const DROP_FILLER_SQL = `
  delete from public.member_without_account_adds where id in (select id from (${FILLER_IDS_SQL}) f);
  delete from auth.users where id in (select id from (${FILLER_IDS_SQL}) f);
`;

const ADD_FILLER_SQL = `
  ${DROP_FILLER_SQL}
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    select f.id, g.org_id, g.id, 'Sam', 'Filler' || lpad(f.n::text, 2, '0'), p.id
    from (${FILLER_IDS_SQL}) f
    join public.groups g on g.id = '${GROUP_B}'
    join public.profiles p on p.org_id = g.org_id and p.email = '${leadsB.email}';
  insert into auth.users (id, email)
    select f.id, 'no-login-' || f.id || '@no-login.invalid' from (${FILLER_IDS_SQL}) f;
  insert into public.team_members (org_id, team_id, profile_id)
    select t.org_id, t.id, f.id from public.teams t, (${FILLER_IDS_SQL}) f where t.id = '${TEAM_ID}';
`;

const DROP_SQL = `
  ${DROP_FILLER_SQL}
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

// Each test starts with every date open and Isaac off the team.
const CLEAR_DATES_SQL = `
  delete from public.serving_signups where team_id = '${TEAM_ID}';
  delete from public.team_members tm using public.profiles p
    where tm.team_id = '${TEAM_ID}' and p.id = tm.profile_id and p.email = '${oneGroup.email}';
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
test.beforeEach(() => runSql(CLEAR_DATES_SQL));
test.afterAll(() => runSql(DROP_SQL));

const openDates = (page: Page) => page.getByRole("button", { name: /^Sign up for / });
const addSomeone = (page: Page) => page.getByRole("button", { name: /^Add someone to / });
const changeWho = (page: Page) => page.getByRole("button", { name: /^Change who is serving on / });
const picker = (page: Page) => page.getByRole("dialog").getByRole("radiogroup", { name: "Who's serving?" });
const bothOrOne = (page: Page) => page.getByRole("dialog").getByRole("group", { name: "Both or one of them?" });
const save = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Save" });
const fromGroup = (page: Page) => page.getByRole("dialog").getByRole("button", { name: /^Choose from / });
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

/** The Sunday on or after today, plus `days`, in the browser's zone. */
const nextSunday = (page: Page, days: number) =>
  page.evaluate((extra) => {
    const d = new Date();
    d.setDate(d.getDate() + ((7 - d.getDay()) % 7) + extra);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }, days);

for (const [who, persona] of [["team lead", "twoGroups"], ["group leader", "leadsB"]] as const) {
  test.describe(`the ${who}`, () => {
    test.use({ persona });

    test("sees Add someone on every open date, the team's members to pick from, and the group only on request", async ({ page }) => {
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

      await fromGroup(page).click();
      await expect(page.getByRole("dialog").getByText("Not on Welcome desk yet")).toBeVisible();
      await expect(picker(page).getByRole("radio", { name: oneGroup.name })).toBeVisible();
      // In the church and not in this group.
      await expect(picker(page).getByRole("radio", { name: leadsC.name })).toHaveCount(0);
      await expect(picker(page).getByRole("radio").nth(3)).toHaveAccessibleName(/^Nora Nolan/);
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

test.describe("the team lead filling a date with a couple", () => {
  test.use({ persona: "twoGroups" });

  for (const viewport of WIDTHS) {
    test(`puts both on it, then one of them, then someone else, at ${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(TEAM_PATH);
      await addSomeone(page).first().click();

      await picker(page).getByRole("radio", { name: /^Nora Nolan/ }).check();
      await expect(bothOrOne(page)).toHaveCount(0);

      await picker(page).getByRole("radio", { name: householdPrimary.name }).check();
      await expect(bothOrOne(page).getByRole("button")).toHaveText([COUPLE, "Just Henry", "Just Chloe"]);
      await expect(bothOrOne(page).getByRole("button", { name: COUPLE })).toHaveAttribute("aria-pressed", "true");
      await expect(save(page)).toBeInViewport({ ratio: 1 });
      await save(page).click();
      await expect(page.getByText(`${COUPLE} are serving on `, { exact: false })).toBeVisible();
      await expect(page.getByRole("button", { name: new RegExp(`^Remove ${COUPLE} from .*\\d`) })).toHaveCount(1);

      await changeWho(page).click();
      await expect(picker(page).getByRole("radio", { name: householdPrimary.name })).toBeChecked();
      await expect(bothOrOne(page).getByRole("button", { name: COUPLE })).toHaveAttribute("aria-pressed", "true");
      await expect(save(page)).toBeDisabled();
      await bothOrOne(page).getByRole("button", { name: "Just Chloe" }).click();
      await save(page).click();
      await expect(page.getByRole("button", { name: new RegExp(`^Remove ${spouse.name} from .*\\d`) })).toHaveCount(1);

      await changeWho(page).click();
      await expect(picker(page).getByRole("radio", { name: spouse.name })).toBeChecked();
      await picker(page).getByRole("radio", { name: /^Nora Nolan/ }).check();
      await save(page).click();
      await expect(page.getByRole("button", { name: /^Remove Nora Nolan from .*\d/ })).toHaveCount(1);
      await expect(changeWho(page)).toHaveCount(1);
    });
  }

  test("is refused two people who are not a couple, by the API", async ({ page }) => {
    await page.goto(TEAM_PATH);
    // The picker's radios carry the profile ids the request takes.
    await addSomeone(page).first().click();
    const henry = await picker(page).getByRole("radio", { name: householdPrimary.name }).getAttribute("value");
    const leo = await picker(page).getByRole("radio", { name: twoGroups.name }).getAttribute("value");
    const res = await page.request.post("/api/serving/assignments", {
      data: { teamId: TEAM_ID, serviceDate: await nextSunday(page, 21), profileIds: [henry, leo] },
    });
    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual({ error: "Those two can't be put on a date together." });

    await page.reload();
    await expect(addSomeone(page)).toHaveCount(WINDOW_WEEKS);
  });
});

test.describe("the group leader choosing someone who is not on the team", () => {
  test.use({ persona: "leadsB" });

  test("adds them to the team and puts them on the date in one save", async ({ page }) => {
    await page.goto(TEAM_PATH);
    const roster = page.getByRole("region", { name: "Team members" });
    await expect(roster.getByText(oneGroup.name)).toHaveCount(0);

    await addSomeone(page).first().click();
    await fromGroup(page).click();
    await picker(page).getByRole("radio", { name: oneGroup.name }).check();
    await expect(page.getByRole("dialog").getByText("We add them to Welcome desk and put them on this date.")).toBeVisible();
    await save(page).click();
    await expect(page.getByText(`${oneGroup.name} is serving on `, { exact: false })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("button", { name: new RegExp(`^Remove ${oneGroup.name} from .*\\d`) })).toHaveCount(1);
    await expect(roster.getByText(oneGroup.name)).toHaveCount(1);
    // On the team now, so listed with it, once, and nobody was added to the group.
    await addSomeone(page).first().click();
    await expect(picker(page).getByRole("radio")).toHaveCount(5);
    await expect(picker(page).getByRole("radio", { name: oneGroup.name })).toHaveCount(1);
    await fromGroup(page).click();
    await expect(picker(page).getByRole("radio", { name: oneGroup.name })).toHaveCount(1);
  });

  test("is offered them when their name is typed into Add someone new", async ({ page }) => {
    const [first, last] = oneGroup.name.split(" ");
    await page.goto(TEAM_PATH);
    await addSomeone(page).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add someone new" }).click();
    await dialog.getByLabel("First name").fill(first.toLowerCase());
    await dialog.getByLabel("Last name").fill(last);
    await expect(dialog.getByText(`${oneGroup.name} is already in `, { exact: false })).toBeVisible();
    await dialog.getByRole("button", { name: `Use ${oneGroup.name} instead` }).click();

    await expect(picker(page).getByRole("radio", { name: oneGroup.name })).toBeChecked();
    await save(page).click();
    await expect(page.getByText(`${oneGroup.name} is serving on `, { exact: false })).toBeVisible();
    await page.reload();
    await addSomeone(page).first().click();
    await fromGroup(page).click();
    await expect(picker(page).getByRole("radio", { name: oneGroup.name })).toHaveCount(1);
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
        serviceDate: await nextSunday(page, 21),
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

test.describe("Who's serving? on a team of 30 or more", () => {
  test.use({ persona: "leadsB" });
  test.beforeAll(() => runSql(ADD_FILLER_SQL));
  test.afterAll(() => runSql(DROP_FILLER_SQL));

  for (const viewport of [
    { width: 390, height: 664 },
    { width: 1280, height: 720 },
  ]) {
    test(`reaches every name with Save and Add someone new in view, at ${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(TEAM_PATH);
      await addSomeone(page).first().click();
      const dialog = page.getByRole("dialog");
      const addNew = dialog.getByRole("button", { name: "Add someone new" });
      const radios = picker(page).getByRole("radio");
      // Whoever an earlier test added to the team is on it too.
      await expect.poll(() => radios.count()).toBeGreaterThanOrEqual(4 + FILLER_COUNT);

      const box = (await dialog.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      await expect(save(page)).toBeInViewport({ ratio: 1 });
      await expect(addNew).toBeInViewport({ ratio: 1 });
      await expect(radios.last()).not.toBeInViewport();

      await radios.first().hover();
      await page.mouse.wheel(0, 5000);
      await expect(radios.last()).toBeInViewport({ ratio: 1 });
      await radios.last().check();
      await expect(save(page)).toBeEnabled();
      await expect(save(page)).toBeInViewport({ ratio: 1 });
      await expect(addNew).toBeInViewport({ ratio: 1 });
      // The page behind stayed where it was.
      expect(await page.evaluate(() => window.scrollY)).toBe(0);

      await dialog.getByRole("searchbox", { name: "Search people" }).fill("Filler17");
      await expect(radios).toHaveCount(1);
      await expect(radios.first()).toHaveAccessibleName(/^Sam Filler17/);
    });
  }

  test("stays inside a very short window, where the dialog itself scrolls to Save", async ({ page }) => {
    const viewport = { width: 1280, height: 420 };
    await page.setViewportSize(viewport);
    await page.goto(TEAM_PATH);
    await addSomeone(page).first().click();
    const dialog = page.getByRole("dialog");
    const box = (await dialog.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    await expect(picker(page).getByRole("radio").first()).toBeInViewport();

    const addNew = dialog.getByRole("button", { name: "Add someone new" });
    await addNew.scrollIntoViewIfNeeded();
    await expect(addNew).toBeInViewport({ ratio: 1 });
    const after = (await dialog.boundingBox())!;
    expect(after.y + after.height).toBeLessThanOrEqual(viewport.height);
  });
});
