import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// The seed's one team takes no requests and has no dates, so both hooks build
// two Group B teams through the stack's own Postgres container (the name
// `supabase start` gives it from config.toml's project_id) and delete them,
// and Chloe's Manage teams, whatever happens between.
//
// Welcome team has sign-ups on and takes requests: Leo leads it, Henry is on
// it and serves a date, and Isaac serves a date though he is not on the team.
// Set-up crew has sign-ups off and takes none: Leo leads it and Henry is on it.
// Zoe leads the group, Chloe holds Manage teams, and the church admin is in the
// group with neither.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const OPEN_TEAM = "b0000000-0000-0000-0000-0000000000f1";
const CLOSED_TEAM = "b0000000-0000-0000-0000-0000000000f2";
const OPEN_NAME = "Welcome team";
const CLOSED_NAME = "Set-up crew";
const OPEN_ABOUT = "Greets people at the door.";
const CLOSED_ABOUT = "Sets out the chairs.";
const ASKER = PERSONAS.oneGroup;
const LEAD = PERSONAS.twoGroups;
const ON_TEAM = PERSONAS.householdPrimary;
const MANAGER = PERSONAS.spouse;

const TEAMS = `'${OPEN_TEAM}', '${CLOSED_TEAM}'`;
const profileOf = (email: string) => `(select id from public.profiles where email = '${email}')`;

const DROP_SQL = `
  delete from public.serving_team_settings where team_id in (${TEAMS});
  delete from public.teams where id in (${TEAMS});
  delete from public.group_member_permissions
    where group_id = '${GROUP_B}' and permission = 'teams' and profile_id = ${profileOf(MANAGER.email)};
`;

const SETUP_SQL = `
  ${DROP_SQL}
  insert into public.teams (id, org_id, group_id, name, description, join_requests_open)
    select v.id::uuid, g.org_id, g.id, v.name, v.about, v.takes
    from public.groups g,
      (values ('${OPEN_TEAM}', '${OPEN_NAME}', '${OPEN_ABOUT}', true),
              ('${CLOSED_TEAM}', '${CLOSED_NAME}', '${CLOSED_ABOUT}', false)) v(id, name, about, takes)
    where g.id = '${GROUP_B}';
  insert into public.serving_team_settings (org_id, team_id, enabled)
    select t.org_id, t.id, true from public.teams t where t.id = '${OPEN_TEAM}';
  insert into public.team_members (org_id, team_id, profile_id, is_leader)
    select t.org_id, t.id, p.id, p.email = '${LEAD.email}'
    from public.teams t
    join public.profiles p on p.org_id = t.org_id
    where t.id in (${TEAMS}) and p.email in ('${LEAD.email}', '${ON_TEAM.email}');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    select p.org_id, '${GROUP_B}', p.id, 'teams' from public.profiles p where p.email = '${MANAGER.email}';
  with booked as (
    insert into public.serving_signups (org_id, team_id, service_date, created_by)
      select t.org_id, t.id, current_date + v.days, p.id
      from public.teams t
      join (values ('${ASKER.email}', 2), ('${ON_TEAM.email}', 9)) v(email, days) on true
      join public.profiles p on p.org_id = t.org_id and p.email = v.email
      where t.id = '${OPEN_TEAM}'
    returning id, org_id, created_by
  )
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    select org_id, id, created_by from booked;
`;

/** Isaac off both teams with no request, then asking the given team if one is named. */
const askerState = (waitingOn?: string) => `
  delete from public.team_join_requests where team_id in (${TEAMS});
  delete from public.team_members where team_id in (${TEAMS}) and profile_id = ${profileOf(ASKER.email)};
  ${
    waitingOn
      ? `insert into public.team_join_requests (org_id, team_id, profile_id)
           select t.org_id, t.id, ${profileOf(ASKER.email)} from public.teams t where t.id = '${waitingOn}';`
      : ""
  }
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

const HOME_PATH = `/g/${GROUP_B}/dashboard`;
const SERVING_PATH = `/g/${GROUP_B}/serving`;
const OPEN_PATH = `${SERVING_PATH}/${OPEN_TEAM}`;
const CLOSED_PATH = `${SERVING_PATH}/${CLOSED_TEAM}`;
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];

// The schedule is one region for each month it shows, and Past dates is a heading.
const MONTH = /^(January|February|March|April|May|June|July|August|September|October|November|December)\b/;
const months = (page: Page) => page.getByRole("region", { name: MONTH });
const card = (page: Page, team: string) => page.getByRole("listitem").filter({ hasText: team });

async function expectNoDates(page: Page) {
  await expect(page.getByRole("region", { name: "Team members" })).toBeVisible();
  await expect(months(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Past dates" })).toHaveCount(0);
  await expect(page.getByText(/open dates?/)).toHaveCount(0);
  await expect(page.getByText("Only people on this team can sign up", { exact: false })).toHaveCount(0);
}

for (const viewport of WIDTHS) {
  test.describe(`at ${viewport.width}`, () => {
    test.use({ viewport });

    test.describe("a member who is not on a team that takes requests", () => {
      test.use({ persona: "oneGroup" });
      test.beforeAll(() => runSql(askerState()));

      test("finds the team on Serving with no line about its dates", async ({ page }) => {
        await page.goto(SERVING_PATH);
        const team = card(page, OPEN_NAME);
        await expect(team.getByRole("link", { name: new RegExp(OPEN_NAME) })).toBeVisible();
        await expect(team.getByText("You can ask to join")).toBeVisible();
        await expect(team.getByText(/dates covered/)).toHaveCount(0);
        await expect(page.getByText("Team members sign up")).toHaveCount(0);
        await expect(page.getByText(CLOSED_NAME)).toHaveCount(0);
      });

      test("opens its page and sees its people and no dates, not even their own", async ({ page }) => {
        await page.goto(OPEN_PATH);
        await expect(page.getByRole("heading", { name: OPEN_NAME })).toBeVisible();
        await expect(page.getByText(OPEN_ABOUT)).toBeVisible();
        const people = page.getByRole("region", { name: "Team members" });
        await expect(people.getByText(LEAD.name)).toBeVisible();
        await expect(people.getByText(ON_TEAM.name)).toBeVisible();
        await expectNoDates(page);
        await expect(page.getByText("You can ask to join this team.")).toBeVisible();
        await expect(page.getByRole("button", { name: "Ask to join" })).toBeVisible();
      });

      test("still sees their own date on Home", async ({ page }) => {
        await page.goto(HOME_PATH);
        await expect(page.getByText("You're serving").first()).toBeVisible();
      });

      test("asks, sees Request sent, and cancels", async ({ page }) => {
        await page.goto(OPEN_PATH);
        await page.getByRole("button", { name: "Ask to join" }).click();
        await expect(page.getByRole("heading", { name: "Request sent" })).toBeVisible();
        await expect(page.getByText("Your request is waiting for an answer.")).toBeVisible();
        await expect(page.getByText("You can ask to join this team.")).toHaveCount(0);
        await expectNoDates(page);

        await page.goto(SERVING_PATH);
        await expect(card(page, OPEN_NAME).getByText("Request sent")).toBeVisible();

        await page.goto(OPEN_PATH);
        await page.getByRole("button", { name: "Cancel request" }).click();
        await expect(page.getByText("Request cancelled.")).toBeVisible();
        await expect(page.getByRole("button", { name: "Ask to join" })).toBeVisible();
      });
    });

    test.describe("a request that waits", () => {
      test.beforeAll(() => runSql(askerState(OPEN_TEAM)));

      for (const [who, persona] of [
        ["the team's lead", "twoGroups"],
        ["the group's leader", "leadsB"],
        ["a member with Manage teams", "spouse"],
      ] as const) {
        test.describe(who, () => {
          test.use({ persona });

          test("sees who asked, and the team's dates", async ({ page }) => {
            await page.goto(OPEN_PATH);
            const asked = page.getByRole("region", { name: "Asked to join" });
            await expect(asked.getByText(ASKER.name)).toBeVisible();
            await expect(asked.getByText(/^Asked (?!to join)/)).toBeVisible();
            await expect(asked.getByRole("button", { name: `Approve ${ASKER.name}` })).toBeVisible();
            await expect(asked.getByRole("button", { name: `Decline ${ASKER.name}` })).toBeVisible();
            await expect(months(page).first()).toBeVisible();
            await expect(page.getByRole("button", { name: "Ask to join" })).toHaveCount(0);
          });

          test("has it in To do on Home", async ({ page }) => {
            await page.goto(HOME_PATH);
            const row = page.getByRole("link", { name: new RegExp(`1 person asked to join ${OPEN_NAME}`) });
            await expect(row).toBeVisible();
            await expect(row.getByText("Approve or decline")).toBeVisible();
          });
        });
      }

      test.describe("a person on the team who cannot approve", () => {
        test.use({ persona: "householdPrimary" });

        test("sees the dates and no request", async ({ page }) => {
          await page.goto(OPEN_PATH);
          await expect(months(page).first()).toBeVisible();
          await expect(page.getByRole("region", { name: "Asked to join" })).toHaveCount(0);
          await expect(page.getByRole("button", { name: "Ask to join" })).toHaveCount(0);
        });
      });

      test.describe("a church admin with no role in the team", () => {
        test.use({ persona: "admin" });

        test("sees no request and no dates, and can ask to join", async ({ page }) => {
          await page.goto(OPEN_PATH);
          await expectNoDates(page);
          await expect(page.getByRole("region", { name: "Asked to join" })).toHaveCount(0);
          await expect(page.getByRole("button", { name: "Ask to join" })).toBeVisible();

          await page.goto(HOME_PATH);
          await expect(page.getByText(/asked to join/)).toHaveCount(0);
        });
      });

      test.describe("the person who asked", () => {
        test.use({ persona: "oneGroup" });

        test("sees no dates while the request waits", async ({ page }) => {
          await page.goto(OPEN_PATH);
          await expect(page.getByRole("heading", { name: "Request sent" })).toBeVisible();
          await expectNoDates(page);
        });
      });
    });

    test.describe("declining", () => {
      test.beforeAll(() => runSql(askerState(OPEN_TEAM)));

      test.describe("the group's leader", () => {
        test.use({ persona: "leadsB" });

        test("declines, and the request is gone", async ({ page }) => {
          await page.goto(OPEN_PATH);
          await page.getByRole("button", { name: `Decline ${ASKER.name}` }).click();
          await expect(page.getByText("Request declined.")).toBeVisible();
          await expect(page.getByRole("region", { name: "Asked to join" })).toHaveCount(0);
        });
      });

      test.describe("the person who was declined", () => {
        test.use({ persona: "oneGroup" });

        test("is not on the team and can ask again", async ({ page }) => {
          await page.goto(OPEN_PATH);
          await expect(page.getByRole("region", { name: "Team members" }).getByText(ASKER.name)).toHaveCount(0);
          await expectNoDates(page);
          await expect(page.getByRole("button", { name: "Ask to join" })).toBeVisible();
        });
      });
    });

    test.describe("approving", () => {
      test.beforeAll(() => runSql(askerState(OPEN_TEAM)));

      test.describe("the team's lead", () => {
        test.use({ persona: "twoGroups" });

        test("approves, and the person is on the team", async ({ page }) => {
          await page.goto(OPEN_PATH);
          await page.getByRole("button", { name: `Approve ${ASKER.name}` }).click();
          await expect(page.getByText(`${ASKER.name} is on the team.`)).toBeVisible();
          await expect(page.getByRole("region", { name: "Asked to join" })).toHaveCount(0);
          await expect(page.getByRole("region", { name: "Team members" }).getByText(ASKER.name)).toBeVisible();

          await page.goto(HOME_PATH);
          await expect(page.getByText(/asked to join/)).toHaveCount(0);
        });
      });

      test.describe("the approved person", () => {
        test.use({ persona: "oneGroup" });

        test("sees the team's dates and no Ask to join", async ({ page }) => {
          await page.goto(OPEN_PATH);
          await expect(months(page).first()).toBeVisible();
          await expect(page.getByRole("button", { name: "Ask to join" })).toHaveCount(0);
          await expect(page.getByRole("heading", { name: "Request sent" })).toHaveCount(0);
        });
      });
    });

    test.describe("a team with sign-ups off that takes no requests", () => {
      test.beforeAll(() => runSql(askerState()));

      test.describe("a member who is not on it", () => {
        test.use({ persona: "oneGroup" });

        test("is not shown the team and cannot open its page", async ({ page }) => {
          await page.goto(SERVING_PATH);
          await expect(page.getByRole("heading", { name: "Serving", exact: true })).toBeVisible();
          await expect(page.getByText(CLOSED_NAME)).toHaveCount(0);

          await page.goto(CLOSED_PATH);
          await expect(page).toHaveURL(new RegExp(`${SERVING_PATH}$`));
          await expect(page.getByRole("region", { name: "Team members" })).toHaveCount(0);
        });
      });

      test.describe("a person on it", () => {
        test.use({ persona: "householdPrimary" });

        test("opens its page from Serving and sees its people and no dates", async ({ page }) => {
          await page.goto(SERVING_PATH);
          await card(page, CLOSED_NAME).getByRole("link", { name: new RegExp(CLOSED_NAME) }).click();
          await expect(page).toHaveURL(new RegExp(`${CLOSED_PATH}$`));
          await expect(page.getByText(CLOSED_ABOUT)).toBeVisible();
          await expect(page.getByRole("region", { name: "Team members" }).getByText(LEAD.name)).toBeVisible();
          await expectNoDates(page);
          await expect(page.getByRole("button", { name: "Ask to join" })).toHaveCount(0);
        });
      });

      for (const [who, persona] of [
        ["its lead", "twoGroups"],
        ["the group's leader", "leadsB"],
        ["a member with Manage teams", "spouse"],
      ] as const) {
        test.describe(who, () => {
          test.use({ persona });

          test("opens its page from Serving", async ({ page }) => {
            await page.goto(SERVING_PATH);
            await card(page, CLOSED_NAME).getByRole("link", { name: new RegExp(CLOSED_NAME) }).click();
            await expect(page).toHaveURL(new RegExp(`${CLOSED_PATH}$`));
            await expect(page.getByRole("heading", { name: CLOSED_NAME })).toBeVisible();
          });
        });
      }
    });

    test.describe("a request that waits on a team that stopped taking them", () => {
      test.use({ persona: "oneGroup" });
      test.beforeAll(() => runSql(askerState(CLOSED_TEAM)));

      test("still finds the team, cancels, and is sent back to Serving", async ({ page }) => {
        await page.goto(SERVING_PATH);
        const team = card(page, CLOSED_NAME);
        await expect(team.getByText("Request sent")).toBeVisible();
        await team.getByRole("link", { name: new RegExp(CLOSED_NAME) }).click();
        await expect(page).toHaveURL(new RegExp(`${CLOSED_PATH}$`));
        await expectNoDates(page);

        await page.getByRole("button", { name: "Cancel request" }).click();
        await expect(page).toHaveURL(new RegExp(`${SERVING_PATH}$`));
        await expect(page.getByText(CLOSED_NAME)).toHaveCount(0);
      });
    });
  });
}

test.describe("Serving in the menu", () => {
  const serving = (page: Page) =>
    page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Serving", exact: true });

  test.describe("a member on no team, while a team takes requests", () => {
    test.use({ persona: "oneGroup" });
    test.beforeAll(() => runSql(askerState()));

    test("has Serving among the group's pages", async ({ page }) => {
      await page.goto(HOME_PATH);
      await expect(serving(page)).toBeVisible();
    });
  });

  test.describe("when no team takes requests", () => {
    test.beforeAll(() =>
      runSql(`update public.teams set join_requests_open = false where id = '${OPEN_TEAM}';`),
    );

    test.describe("a member on no team", () => {
      test.use({ persona: "oneGroup" });

      test("has no Serving among the group's pages", async ({ page }) => {
        await page.goto(HOME_PATH);
        await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
        await expect(serving(page)).toHaveCount(0);
      });

      test("is offered nothing on the page of a team with sign-ups on", async ({ page }) => {
        await page.goto(OPEN_PATH);
        await expectNoDates(page);
        await expect(page.getByRole("button", { name: "Ask to join" })).toHaveCount(0);
        await expect(page.getByText("You can ask to join this team.")).toHaveCount(0);
      });
    });

    for (const [who, persona] of [
      ["a team lead", "twoGroups"],
      ["the group's leader", "leadsB"],
      ["a member with Manage teams", "spouse"],
      ["a person on a team", "householdPrimary"],
    ] as const) {
      test.describe(who, () => {
        test.use({ persona });

        test("has Serving among the group's pages", async ({ page }) => {
          await page.goto(HOME_PATH);
          await expect(serving(page)).toBeVisible();
        });
      });
    }
  });
});
