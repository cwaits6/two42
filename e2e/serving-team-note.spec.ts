import { execFileSync } from "node:child_process";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// The seed has no note sent with a team's open dates, so both hooks build a
// Group B team with Leo as its lead and Henry as a plain member, and one send
// from Leo carrying a note, through the stack's own Postgres container (the
// name `supabase start` gives it from config.toml's project_id). The afterAll
// deletes the team, and the send with it, whatever happens between.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const TEAM_ID = "b0000000-0000-0000-0000-0000000000ea";
const TEAM_NAME = "Nursery helpers";
const LEAD = PERSONAS.twoGroups;
const NOTE = "Two rooms need a second adult this month.";
const HEADING = `Note from ${LEAD.name}`;

const DROP_SQL = `
  delete from public.serving_team_settings where team_id = '${TEAM_ID}';
  delete from public.teams where id = '${TEAM_ID}';
`;

// The open date is a year out, so the note is still showing on any day the suite runs.
const SETUP_SQL = `
  ${DROP_SQL}
  insert into public.teams (id, org_id, group_id, name)
    select '${TEAM_ID}', g.org_id, g.id, '${TEAM_NAME}'
    from public.groups g where g.id = '${GROUP_B}';
  insert into public.serving_team_settings (org_id, team_id, enabled)
    select t.org_id, t.id, true from public.teams t where t.id = '${TEAM_ID}';
  insert into public.team_members (org_id, team_id, profile_id, is_leader)
    select t.org_id, t.id, p.id, p.email = '${LEAD.email}'
    from public.teams t
    join public.profiles p on p.org_id = t.org_id
    where t.id = '${TEAM_ID}'
      and p.email in ('${LEAD.email}', '${PERSONAS.householdPrimary.email}');
  insert into public.serving_broadcasts (org_id, team_id, sent_by, subject, open_dates, recipient_count, note)
    select t.org_id, t.id, p.id, 'Open dates', array[(current_date + 365)], 1, '${NOTE}'
    from public.teams t
    join public.profiles p on p.org_id = t.org_id and p.email = '${LEAD.email}'
    where t.id = '${TEAM_ID}';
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

const TEAM_PATH = `/g/${GROUP_B}/serving/${TEAM_ID}`;
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];

for (const viewport of WIDTHS) {
  test.describe(`at ${viewport.width}`, () => {
    test.use({ viewport });

    test.describe("a member of the team", () => {
      test.use({ persona: "householdPrimary" });

      test("reads the note and who sent it", async ({ page }) => {
        await page.goto(TEAM_PATH);
        await expect(page.getByRole("heading", { name: TEAM_NAME })).toBeVisible();
        const note = page.getByRole("region", { name: HEADING });
        await expect(note).toBeVisible();
        await expect(note.getByText(NOTE)).toBeVisible();
      });
    });

    test.describe("the team lead who sent it", () => {
      test.use({ persona: "twoGroups" });

      test("reads the note", async ({ page }) => {
        await page.goto(TEAM_PATH);
        await expect(page.getByRole("region", { name: HEADING }).getByText(NOTE)).toBeVisible();
      });
    });

    test.describe("a group member who is not on the team", () => {
      test.use({ persona: "oneGroup" });

      test("opens the team's page and is shown no note", async ({ page }) => {
        await page.goto(TEAM_PATH);
        await expect(page.getByRole("heading", { name: TEAM_NAME })).toBeVisible();
        await expect(page.getByRole("region", { name: "Team members" })).toBeVisible();
        await expect(page.getByText(NOTE)).toHaveCount(0);
        await expect(page.getByText(HEADING)).toHaveCount(0);
      });
    });
  });
}

test.describe("a team with serving sign-ups off", () => {
  test.beforeAll(() =>
    runSql(`update public.serving_team_settings set enabled = false where team_id = '${TEAM_ID}';`),
  );
  test.use({ persona: "twoGroups" });

  test("shows its lead no note", async ({ page }) => {
    await page.goto(TEAM_PATH);
    await expect(page.getByRole("region", { name: "Team members" })).toBeVisible();
    await expect(page.getByText(NOTE)).toHaveCount(0);
  });
});
