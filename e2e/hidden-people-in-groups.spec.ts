import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, GROUP_C, ORG_NAME, PERSONAS } from "./fixtures/personas";

// Chloe hides her details. She shares Group B with Isaac, with Zoe, who leads it
// and is not a church admin, and with the church admin, and no group with Amelia.
// The hooks list her again, close the directory again, and delete Isaac's block
// and report of her. Zoe's tests build two Group B teams, an invite link and
// a permission for her, and a place in Leadership, and delete them.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const { spouse: chloe, oneGroup: isaac, householdPrimary: henry, leadsC: amelia } = PERSONAS;
const CHLOE = "a0000000-0000-0000-0000-000000000112";
const ORG = `(select id from public.organizations where name = '${ORG_NAME}')`;
const PHONE_DIGITS = /555.?0112/;

const CLEAR_SQL = `
  delete from public.content_reports where reported_profile_id = '${CHLOE}';
  delete from public.blocked_people where blocked_id = '${CHLOE}';
  update public.profiles set is_unlisted = false where id = '${CHLOE}';
  update public.organizations set directory_visibility = 'shared_groups' where id = ${ORG};
`;

function runSql(sql: string) {
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-c", sql],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

// Chloe leads Greeters and has served on it once; Ushers is empty.
const GREETERS = "b0000000-0000-0000-0000-0000000593a1";
const USHERS = "b0000000-0000-0000-0000-0000000593a2";
const INVITE_TOKEN = "b0000000-0000-4000-8000-0000000593a3";
const CLEAR_LEADER_SQL = `
  delete from public.teams where id in ('${GREETERS}', '${USHERS}');
  delete from public.group_invites where token = '${INVITE_TOKEN}';
  delete from public.class_teachers where group_id = '${GROUP_B}' and profile_id = '${CHLOE}';
  delete from public.group_member_permissions where group_id = '${GROUP_B}' and profile_id = '${CHLOE}';
`;
const LEADER_SQL = `
  ${CLEAR_LEADER_SQL}
  insert into public.teams (id, org_id, group_id, name, is_serving_role)
    select t.id::uuid, g.org_id, g.id, t.name, true
    from public.groups g, (values ('${GREETERS}', 'Greeters'), ('${USHERS}', 'Ushers')) t (id, name)
    where g.id = '${GROUP_B}';
  insert into public.serving_team_settings (org_id, team_id, enabled, window_weeks)
    select org_id, id, true, 4 from public.teams where id = '${GREETERS}';
  insert into public.team_members (org_id, team_id, profile_id, is_leader)
    select org_id, id, '${CHLOE}', true from public.teams where id = '${GREETERS}';
  with served as (
    insert into public.serving_signups (org_id, team_id, service_date, created_by)
      select org_id, id, (date_trunc('week', now()) - interval '8 days')::date, '${CHLOE}'
      from public.teams where id = '${GREETERS}'
      returning org_id, id
  )
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    select org_id, id, '${CHLOE}' from served;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    select org_id, id, '${CHLOE}', 'prayer' from public.groups where id = '${GROUP_B}';
  insert into public.group_invites (org_id, group_id, token, created_by)
    select org_id, id, '${INVITE_TOKEN}', '${CHLOE}' from public.groups where id = '${GROUP_B}';
`;

test.beforeAll(() => runSql(`${CLEAR_SQL} update public.profiles set is_unlisted = true where id = '${CHLOE}';`));
test.afterAll(() => runSql(CLEAR_SQL));

const row = (page: Page, name: string) => page.getByRole("button", { name });

/** Every answer the page reads from the database, as text. */
function databaseAnswers(page: Page) {
  const reads: Promise<{ url: string; body: string }>[] = [];
  page.on("response", (response) => {
    if (response.request().method() === "OPTIONS" || !response.url().includes("/rest/v1/")) return;
    reads.push(response.text().then((body) => ({ url: response.url(), body }), () => ({ url: response.url(), body: "" })));
  });
  return () => Promise.all(reads);
}

async function expectNameOnly(page: Page) {
  await page.goto(`/g/${GROUP_B}/directory`);
  await page.getByLabel("Search members").fill("Chloe");
  await expect(row(page, chloe.name)).toHaveText(`CM${chloe.name}`);
  await row(page, chloe.name).click();
  await expect(page.getByRole("heading", { name: chloe.name })).toBeVisible();
  const panel = page.getByRole("main");
  await expect(panel.getByRole("button", { name: "More actions" })).toBeVisible();
  await expect(panel.getByRole("link", { name: /@|555/ })).toHaveCount(0);
  await expect(panel.getByText(/October 21|505 Example Drive|Spouse|Save contact|Message/)).toHaveCount(0);
}

for (const width of [390, 1280]) {
  test.describe(`in her group, at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } });

    test.describe("a member", () => {
      test.use({ persona: "oneGroup" });

      test("finds her name, and her page and the data behind it hold nothing more", async ({ page }) => {
        const answers = databaseAnswers(page);
        await expectNameOnly(page);
        const read = await answers();
        const released = read.find(({ url }) => url.includes("/rpc/hidden_group_people"));
        const person = JSON.parse(released?.body ?? "[]").find((p: { id: string }) => p.id === CHLOE);
        expect(Object.keys(person).sort()).toEqual([
          "avatar_url", "first_name", "group_ids", "has_login", "id", "last_name", "preferred_name", "suffix",
        ]);
        expect(person.group_ids).toEqual([GROUP_B]);
        for (const { body } of read) {
          expect(body).not.toContain(chloe.email);
          expect(body).not.toMatch(PHONE_DIGITS);
        }
      });
    });

    test.describe("a church admin, who can read her profile", () => {
      test.use({ persona: "admin" });
      test("gets the same page", async ({ page }) => expectNameOnly(page));
    });

    test.describe("her spouse", () => {
      test.use({ persona: "householdPrimary" });
      test("gets the same page", async ({ page }) => expectNameOnly(page));
    });
  });
}

test.describe("the rest of the directory", () => {
  test.use({ persona: "oneGroup" });

  test("leaves her out of Female, Birthdays and her household", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/directory`);
    await expect(row(page, chloe.name)).toBeVisible();
    await page.getByRole("button", { name: /^Female/ }).or(page.getByRole("radio", { name: /^Female/ })).first().click();
    await expect(row(page, "Zoe Dummyfield")).toBeVisible();
    await expect(row(page, chloe.name)).toHaveCount(0);

    await page.goto(`/g/${GROUP_B}/directory/birthdays`);
    await expect(page.getByRole("link", { name: new RegExp(henry.name) })).toBeVisible();
    await expect(page.getByRole("link", { name: /Chloe/ })).toHaveCount(0);

    await page.goto(`/g/${GROUP_B}/directory/families`);
    await expect(page.getByRole("button", { name: /Mockingham/ })).toHaveCount(1);
    await expect(page.getByRole("button", { name: /Mockingham/ })).toContainText("Henry");
    await expect(page.getByText(/Chloe/)).toHaveCount(0);
  });
});

test.describe("someone who shares no group with her", () => {
  test.use({ persona: "leadsC" });

  test("finds no trace of her, even with the directory open to the whole church", async ({ page }) => {
    runSql(`update public.organizations set directory_visibility = 'org' where id = ${ORG};`);
    try {
      const answers = databaseAnswers(page);
      await page.goto(`/directory?person=${CHLOE}`);
      const scope = page.getByRole("combobox", { name: "Show people from" });
      await scope.click();
      await page.getByRole("option", { name: `Everyone in ${ORG_NAME}` }).click();
      await expect(row(page, henry.name)).toBeVisible();
      await expect(page.getByText(/Chloe/)).toHaveCount(0);
      for (const { url, body } of await answers()) {
        if (url.includes("/rpc/hidden_group_people")) expect(body).not.toContain(CHLOE);
        expect(body).not.toContain(chloe.email);
      }
      const refused = await page.request.post("/api/reports", { data: { kind: "profile", id: CHLOE, note: null } });
      expect(refused.status()).toBe(404);
      expect(await refused.json()).toEqual({ error: "Not found" });
      await page.goto(`/g/${GROUP_C}/directory`);
      await expect(row(page, amelia.name)).toBeVisible();
      await expect(page.getByText(/Chloe/)).toHaveCount(0);
    } finally {
      runSql(`update public.organizations set directory_visibility = 'shared_groups' where id = ${ORG};`);
    }
  });
});

test.describe("a leader who is not a church admin", () => {
  test.use({ persona: "leadsB" });
  test.beforeAll(() => runSql(LEADER_SQL));
  test.afterAll(() => runSql(CLEAR_LEADER_SQL));

  test("sees her by name wherever the group's people are listed", async ({ page }) => {
    const main = page.getByRole("main");
    await page.goto(`/g/${GROUP_B}/serving`);
    await expect(main.getByRole("link", { name: /Greeters/ })).toContainText(chloe.name);

    await page.goto(`/g/${GROUP_B}/serving/${GREETERS}`);
    await expect(page.getByRole("region", { name: "Team members" }).getByText(chloe.name)).toBeVisible();

    await page.goto(`/g/${GROUP_B}/settings/teams`);
    // Early in January her serving date is in last year, outside the default range.
    await main.getByRole("button", { name: "All time" }).click();
    await expect(main.getByRole("table").getByRole("cell", { name: chloe.name })).toBeVisible();
    await main.getByRole("button", { name: "Members of Greeters" }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: `Remove ${chloe.name} from Greeters` })).toBeVisible();

    await page.goto(`/g/${GROUP_B}/settings/permissions`);
    await expect(main.getByRole("button", { name: `Edit permissions for ${chloe.name}` })).toBeVisible();

    await page.goto(`/g/${GROUP_B}/settings/invites`);
    await expect(main.getByText(new RegExp(chloe.name))).toBeVisible();

    await page.goto(`/g/${GROUP_B}/settings/details`);
    await main.getByRole("combobox", { name: "Team" }).click();
    await page.getByRole("option", { name: "Greeters" }).click();
    await main.getByRole("button", { name: "Turn on prayer team" }).click();
    await expect(page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("listitem")).toHaveText([chloe.name]);
  });

  test("can choose her for a serving date, a team and Leadership, and then sees her there", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/serving/${GREETERS}`);
    await page.getByRole("button", { name: /^Add someone to / }).first().click();
    await expect(page.getByRole("dialog").getByRole("radio", { name: chloe.name })).toBeVisible();

    await page.goto(`/g/${GROUP_B}/serving/${USHERS}`);
    await page.getByRole("region", { name: "Team members" }).getByRole("button", { name: "Add person" }).click();
    await expect(page.getByRole("button", { name: `Add ${chloe.name} to Ushers` })).toBeVisible();

    await page.goto(`/g/${GROUP_B}/settings/teams`);
    await page.getByRole("button", { name: "Members of Ushers" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Add/ }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: `Add ${chloe.name} to Ushers` })).toBeVisible();

    await page.goto(`/g/${GROUP_B}/about/edit`);
    await page.getByRole("button", { name: "Add member" }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: `Add ${chloe.name}` })).toBeVisible();

    runSql(`insert into public.class_teachers (org_id, group_id, profile_id)
      select org_id, id, '${CHLOE}' from public.groups where id = '${GROUP_B}';`);
    await page.reload();
    await expect(page.getByRole("button", { name: `Remove ${chloe.name}` })).toBeVisible();
    await page.goto(`/g/${GROUP_B}/about`);
    await expect(page.getByRole("main").getByText(chloe.name)).toBeVisible();
  });
});

test("a member reports and blocks her from her page, and the report reaches the church admin", async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("baseURL is not configured");
  const member = await openAs(browser, baseURL, "oneGroup");
  const admin = await openAs(browser, baseURL, "admin");
  try {
    const { page } = member;
    await expectNameOnly(page);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Report profile" }).click();
    const report = page.getByRole("dialog");
    await report.getByRole("button", { name: "Send report" }).click();
    await report.getByRole("button", { name: "Done" }).click();

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: /^Block/ }).click();
    await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: /^Block/ }).click();
    await expect(page.getByRole("button", { name: /^Unblock/ })).toBeVisible();
    await page.goto("/settings");
    await expect(page.getByText(chloe.name)).toBeVisible();

    await admin.page.goto("/admin/reports");
    const open = admin.page.getByRole("list", { name: "Open reports" }).getByRole("listitem").filter({ hasText: chloe.name });
    await expect(open).toContainText(`Reported by ${isaac.name}`);
  } finally {
    await member.context.close();
    await admin.context.close();
  }
});
