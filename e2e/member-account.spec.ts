import { execFileSync } from "node:child_process";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, GROUP_C, PERSONAS } from "./fixtures/personas";

// The seed has nobody without an account, so the hooks add Nia Newell to
// Group B the way the app adds one, and remove her afterwards; one test also
// puts her in Group C for its duration. No email is
// sent: the tests stop at the dialogs, and the refused requests never reach one.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = "supabase_db_small-group-hub";
const NIA_ID = "b0000000-0000-0000-0000-0000000000f1";
const NIA = "Nia Newell";
const DIRECTORY = `/g/${GROUP_B}/directory`;
const { oneGroup, leadsB } = PERSONAS;

const ALSO_IN_C_SQL = `
  insert into public.group_members (org_id, group_id, profile_id, role)
    select g.org_id, g.id, '${NIA_ID}', 'member' from public.groups g where g.id = '${GROUP_C}';
`;
const NOT_IN_C_SQL = `
  delete from public.group_members where group_id = '${GROUP_C}' and profile_id = '${NIA_ID}';
`;

const DROP_SQL = `
  delete from public.member_without_account_adds where id = '${NIA_ID}';
  delete from auth.users where id = '${NIA_ID}';
`;

const SETUP_SQL = `
  ${DROP_SQL}
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    select '${NIA_ID}', g.org_id, g.id, 'Nia', 'Newell', p.id
    from public.groups g
    join public.profiles p on p.org_id = g.org_id and p.email = '${leadsB.email}'
    where g.id = '${GROUP_B}';
  insert into auth.users (id, email) values ('${NIA_ID}', 'no-login-${NIA_ID}@no-login.invalid');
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

test.describe("the group's leader", () => {
  test.use({ persona: "leadsB" });

  test("sees Invite to two42 and Link to account for a member without an account", async ({ page }) => {
    await page.goto(DIRECTORY);
    await page.getByRole("button", { name: "Edit members" }).click();
    await page.getByRole("button", { name: `Edit ${NIA}` }).click();

    const edit = page.getByRole("dialog", { name: "Edit member" });
    await expect(edit.getByRole("button", { name: "Invite to two42" })).toBeVisible();
    await expect(edit.getByRole("button", { name: "Link to account" })).toBeVisible();

    await edit.getByRole("button", { name: "Invite to two42" }).click();
    const invite = page.getByRole("dialog", { name: "Invite to two42" });
    await expect(invite.getByLabel("Email")).toBeVisible();
    await expect(invite.getByRole("button", { name: "Send invite" })).toBeVisible();
  });

  test("picks the account to link from people with an account, by name", async ({ page }) => {
    await page.goto(DIRECTORY);
    await page.getByRole("button", { name: "Edit members" }).click();
    await page.getByRole("button", { name: `Edit ${NIA}` }).click();
    await page.getByRole("dialog", { name: "Edit member" }).getByRole("button", { name: "Link to account" }).click();

    const link = page.getByRole("dialog", { name: "Link to account" });
    // Nobody is listed until a name is typed, and the member herself is never offered.
    await expect(link.getByRole("listitem")).toHaveCount(0);
    await link.getByLabel("Search accounts").fill("Nia");
    await expect(link.getByText("No account matches that name.")).toBeVisible();
    await link.getByLabel("Search accounts").fill(oneGroup.name);
    await expect(link.getByRole("button", { name: oneGroup.name })).toBeVisible();
    await expect(link.getByRole("button", { name: "Send request" })).toBeDisabled();
  });

  test("gets no Invite to two42 or Link to account once the member is also in a group they don't lead", async ({
    page,
  }) => {
    runSql(ALSO_IN_C_SQL);
    try {
      await page.goto(DIRECTORY);
      await page.getByRole("button", { name: "Edit members" }).click();
      await page.getByRole("button", { name: `Edit ${NIA}` }).click();

      const edit = page.getByRole("dialog", { name: "Edit member" });
      await expect(edit.getByText("Only a church admin can do this for someone in more than one group.")).toBeVisible();
      await expect(edit.getByRole("button", { name: "Invite to two42" })).toHaveCount(0);
      await expect(edit.getByRole("button", { name: "Link to account" })).toHaveCount(0);

      const base = `/api/groups/${GROUP_B}/members/${NIA_ID}`;
      const invite = await page.request.post(`${base}/invite`, { data: { email: "nia.newell@example.test" } });
      expect(invite.status()).toBe(403);
      const link = await page.request.post(`${base}/link`, { data: { accountId: NIA_ID } });
      expect(link.status()).toBe(403);
    } finally {
      runSql(NOT_IN_C_SQL);
    }
  });

  test("gets no Invite to two42 or Link to account on a member who has an account", async ({ page }) => {
    await page.goto(DIRECTORY);
    await page.getByRole("button", { name: "Edit members" }).click();
    await page.getByRole("button", { name: `Edit ${oneGroup.name}` }).click();

    const edit = page.getByRole("dialog", { name: "Edit member" });
    await expect(edit).toBeVisible();
    await expect(edit.getByRole("button", { name: "Invite to two42" })).toHaveCount(0);
    await expect(edit.getByRole("button", { name: "Link to account" })).toHaveCount(0);
  });
});

test.describe("a member of the group who is not a leader", () => {
  test.use({ persona: "oneGroup" });

  test("sees the member without an account, and no way to invite or link them", async ({ page }) => {
    await page.goto(DIRECTORY);
    await expect(page.getByRole("button", { name: `${NIA} No account` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit members" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Edit ${NIA}` })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Invite to two42" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Link to account" })).toHaveCount(0);

    const base = `/api/groups/${GROUP_B}/members/${NIA_ID}`;
    const invite = await page.request.post(`${base}/invite`, { data: { email: "nia.newell@example.test" } });
    expect(invite.status()).toBe(403);
    const link = await page.request.post(`${base}/link`, { data: { accountId: NIA_ID } });
    expect(link.status()).toBe(403);
  });
});
