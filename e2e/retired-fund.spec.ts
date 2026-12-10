import { execFileSync } from "node:child_process";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

const MINE = "Spec fund Isaac retired";
const THEIRS = "Spec fund Leo retired";
const HINT = "You can reopen it from Hidden from members on the Give page.";

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "supabase_db_small-group-hub", "psql", "-U", "postgres", "-d", "postgres", "-Atq", "-c", statement],
    { encoding: "utf8" },
  ).trim();
}

function removeEverythingCreated() {
  sql(`delete from public.giving_funds where name in ('${MINE}', '${THEIRS}');`);
}

test.beforeAll(() => {
  removeEverythingCreated();
  const profile = (email: string) => `(select id from public.profiles where email = '${email}')`;
  sql(`
    insert into public.giving_funds (org_id, group_id, name, steward_id, is_active)
      select org_id, id, v.name, v.steward, false from public.groups,
        (values ('${MINE}', ${profile(PERSONAS.oneGroup.email)}),
                ('${THEIRS}', ${profile(PERSONAS.twoGroups.email)})) v(name, steward)
      where id = '${GROUP_B}';
    insert into public.giving_fund_methods (fund_id, org_id, group_id, method, custom_handle)
      select id, org_id, group_id, 'venmo', '@spec' from public.giving_funds
      where name in ('${MINE}', '${THEIRS}');`);
});

test.afterAll(removeEverythingCreated);

test("a member sees the fund they retired under Hidden from members, and no other member's", async ({ browser }) => {
  const baseURL = test.info().project.use.baseURL!;
  const isaac = await openAs(browser, baseURL, "oneGroup");
  const leo = await openAs(browser, baseURL, "twoGroups");
  const henry = await openAs(browser, baseURL, "householdPrimary");
  try {
    await isaac.page.goto(`/g/${GROUP_B}/give`);
    const isaacHidden = isaac.page.getByRole("region", { name: "Hidden from members" });
    await expect(isaacHidden.getByText(MINE)).toBeVisible();
    await expect(isaacHidden.getByLabel(`Edit ${MINE}`)).toBeVisible();
    await expect(isaac.page.getByText(THEIRS)).toHaveCount(0);

    await leo.page.goto(`/g/${GROUP_B}/give`);
    const leoHidden = leo.page.getByRole("region", { name: "Hidden from members" });
    await expect(leoHidden.getByText(THEIRS)).toBeVisible();
    await expect(leo.page.getByText(MINE)).toHaveCount(0);

    await henry.page.goto(`/g/${GROUP_B}/give`);
    await expect(henry.page.getByRole("heading", { name: "Give" })).toBeVisible();
    await expect(henry.page.getByText(MINE)).toHaveCount(0);
    await expect(henry.page.getByText(THEIRS)).toHaveCount(0);
  } finally {
    await isaac.context.close();
    await leo.context.close();
    await henry.context.close();
  }
});

test("a member reopens the fund they retired, and is told where to find it before retiring it again", async ({ browser }) => {
  const baseURL = test.info().project.use.baseURL!;
  const isaac = await openAs(browser, baseURL, "oneGroup");
  const henry = await openAs(browser, baseURL, "householdPrimary");
  try {
    const { page } = isaac;
    const hidden = page.getByRole("region", { name: "Hidden from members" });

    await page.goto(`/g/${GROUP_B}/give`);
    await hidden.getByLabel(`Edit ${MINE}`).click();
    await expect(page.getByText(HINT)).toHaveCount(0);
    await page.getByRole("button", { name: "Reopen fund" }).click();
    await page.waitForURL(`**/g/${GROUP_B}/give`);
    await expect(page.getByText(MINE)).toBeVisible();
    await expect(hidden.getByText(MINE)).toHaveCount(0);

    await henry.page.goto(`/g/${GROUP_B}/give`);
    await expect(henry.page.getByText(MINE)).toBeVisible();

    const fundId = sql(`select id from public.giving_funds where name = '${MINE}';`);
    await page.goto(`/g/${GROUP_B}/give/${fundId}/edit`);
    await expect(page.getByText(HINT)).toBeVisible();
    await page.getByRole("button", { name: "Retire fund" }).click();
    await page.waitForURL(`**/g/${GROUP_B}/give`);
    await expect(hidden.getByText(MINE)).toBeVisible();

    await henry.page.reload();
    await expect(henry.page.getByRole("heading", { name: "Give" })).toBeVisible();
    await expect(henry.page.getByText(MINE)).toHaveCount(0);
  } finally {
    await isaac.context.close();
    await henry.context.close();
  }
});
