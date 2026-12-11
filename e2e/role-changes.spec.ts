import { execFileSync } from "node:child_process";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// Role changes is a church admin's record of who became or stopped being a
// leader. No client can write it, so the hooks add one known line through the
// stack's own Postgres container and delete it again, whatever happens between.
const DB_CONTAINER = "supabase_db_small-group-hub";
const LINE = `${PERSONAS.oneGroup.name} became a leader of Group B.`;

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-tA", "-c", sql],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

let rowId = "";

test.beforeAll(() => {
  rowId = psql(`
    insert into public.role_changes (org_id, group_id, profile_id, actor_id, change)
    select person.org_id, '${GROUP_B}', person.id, actor.id, 'leader_added'
      from public.profiles person
      join public.profiles actor on actor.org_id = person.org_id
      where person.email = '${PERSONAS.oneGroup.email}' and actor.email = '${PERSONAS.admin.email}'
    returning id;
  `);
  expect(rowId).toMatch(/^[0-9a-f-]{36}$/);
});

test.afterAll(() => {
  if (rowId) psql(`delete from public.role_changes where id = '${rowId}';`);
});

test.describe("a church admin", () => {
  test.use({ persona: "admin" });

  test("sees who became a leader, and who made them one", async ({ page }) => {
    await page.goto("/admin/settings/role-changes");
    const line = page.getByText(LINE).first();
    await expect(line).toBeVisible();
    await expect(page.getByText(`By ${PERSONAS.admin.name}`).first()).toBeVisible();
  });
});

for (const persona of ["leadsB", "oneGroup"] as const) {
  test.describe(`${persona === "leadsB" ? "a group leader" : "a member"}`, () => {
    test.use({ persona });

    test("cannot reach the church's role changes", async ({ page }) => {
      await page.goto("/admin/settings/role-changes");
      await expect(page).not.toHaveURL(/\/admin\/settings\/role-changes/);
      await expect(page.getByText(LINE)).toHaveCount(0);
    });
  });
}
