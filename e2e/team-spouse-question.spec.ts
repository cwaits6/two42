import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PASSWORD, PERSONAS } from "./fixtures/personas";

// A Group B team with Leo as its lead, and Sam, a grown child with an account
// in Henry and Chloe's household, all in Group B. The hooks build both through
// the stack's own Postgres container and delete them; each test starts with
// Leo alone on the team, and Sam listed and stored as it says.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const TEAM_ID = "b0000000-0000-0000-0000-0000000e2606";
const TEAM_PATH = `/g/${GROUP_B}/serving/${TEAM_ID}`;
const SAM = { id: "0e2e0000-0000-4000-8000-000000000606", email: "sam.mockingham.e2e@example.test", name: "Sam Mockingham" };
const { householdPrimary: HENRY, spouse: CHLOE, twoGroups: LEO } = PERSONAS;

function sql(statement: string) {
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-c", statement],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

const DROP_SQL = `
  delete from public.teams where id = '${TEAM_ID}';
  delete from auth.users where id = '${SAM.id}';
  delete from public.access_requests where email = '${SAM.email}';
`;

const SETUP_SQL = `
  ${DROP_SQL}
  insert into public.teams (id, org_id, group_id, name)
    select '${TEAM_ID}', g.org_id, g.id, 'Greeters' from public.groups g where g.id = '${GROUP_B}';
  insert into public.team_members (org_id, team_id, profile_id, is_leader)
    select t.org_id, t.id, p.id, true from public.teams t
    join public.profiles p on p.org_id = t.org_id and p.email = '${LEO.email}' where t.id = '${TEAM_ID}';
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    select g.org_id, '${SAM.name}', '${SAM.email}', 'approved', 'member', now() from public.groups g where g.id = '${GROUP_B}';
  insert into auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current,
    email_change_confirm_status, phone_change, phone_change_token, raw_app_meta_data, raw_user_meta_data
  ) select '${SAM.id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${SAM.email}',
      crypt('${PASSWORD}', gen_salt('bf', 10)), now(), now(), now(), '', '', '', '', '', 0, '', '',
      jsonb_build_object('provider', 'email', 'org_id', g.org_id), '{"first_name": "Sam", "last_name": "Mockingham", "full_name": "${SAM.name}"}'
    from public.groups g where g.id = '${GROUP_B}';
  update public.profiles sam
     set setup_completed = true, approved_at = now(), role = 'member', family_id = henry.family_id
    from public.profiles henry where sam.id = '${SAM.id}' and henry.email = '${HENRY.email}';
  insert into public.group_members (org_id, group_id, profile_id)
    select g.org_id, g.id, '${SAM.id}' from public.groups g where g.id = '${GROUP_B}' on conflict do nothing;
`;

/** Leo alone on the team, and Sam stored with this relationship. */
function start(relationship: "child" | "primary", then = "") {
  sql(`
    delete from public.team_members where team_id = '${TEAM_ID}' and not is_leader;
    update public.profiles set relationship = '${relationship}', is_unlisted = false where id = '${SAM.id}';
    ${then}`);
}

test.beforeAll(() => sql(SETUP_SQL));
test.afterAll(() => sql(DROP_SQL));

test.use({ persona: "twoGroups" });

const dialog = (page: Page) => page.getByRole("dialog");
const addButton = (page: Page, name: string) => page.getByRole("button", { name: `Add ${name} to Greeters` });

async function openAdd(page: Page) {
  await page.goto(TEAM_PATH);
  await page.getByRole("button", { name: "Add person" }).click();
}

for (const width of [390, 1280]) {
  test(`at ${width}, adding one of a couple names the spouse and never their grown child`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    start("child");
    await openAdd(page);
    await expect(addButton(page, SAM.name)).toBeVisible();

    await addButton(page, HENRY.name).click();
    await expect(dialog(page)).toContainText(`Also add ${CHLOE.name}?`);
    await expect(dialog(page)).not.toContainText("Sam");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await addButton(page, CHLOE.name).click();
    await expect(dialog(page)).toContainText(`Also add ${HENRY.name}?`);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);

    await addButton(page, SAM.name).click();
    await expect(page.getByText(`Added ${SAM.name} to Greeters.`)).toBeVisible();
    await expect(page.getByText("Also add")).toHaveCount(0);
  });
}

const ADD_SAM = `insert into public.team_members (org_id, team_id, profile_id)
  select t.org_id, t.id, '${SAM.id}' from public.teams t where t.id = '${TEAM_ID}';`;
const HIDE_SAM = `update public.profiles set is_unlisted = true where id = '${SAM.id}';`;

for (const [where, then] of [
  ["in the group", ""],
  ["already on the team", ADD_SAM],
  ["hidden from the directory", HIDE_SAM],
] as const) {
  test(`with a third person stored as Primary ${where}, adding one of them asks nothing and adds only them`, async ({ page }) => {
    start("primary", then);
    await openAdd(page);
    await addButton(page, HENRY.name).click();
    await expect(page.getByText(`Added ${HENRY.name} to Greeters.`)).toBeVisible();
    await expect(page.getByText("Also add")).toHaveCount(0);

    await page.goto(TEAM_PATH);
    await expect(page.getByRole("button", { name: `Remove ${HENRY.name} from Greeters` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Remove ${CHLOE.name} from Greeters` })).toHaveCount(0);
  });
}
