import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, GROUP_C, ORG_NAME, PERSONAS } from "./fixtures/personas";

// Leo, in Group B and Group C, and Henry, in Group A and Group B, live in two
// households. Zoe and Isaac see both of them; Amelia, in Group C alone, sees only
// Leo. The hooks take away every link and request of the two, list Henry in the
// directory again, and add and delete Nola Newell, a member without an account.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const { twoGroups: leo, householdPrimary: henry } = PERSONAS;
const LEO = "a0000000-0000-0000-0000-000000000121";
const HENRY = "a0000000-0000-0000-0000-000000000111";
const NOLA = "b0000000-0000-0000-0000-0000000609f1";
const REQUESTS = "Family requests";

const CLEAR_SQL = `
  delete from public.family_links where parent_id in ('${LEO}', '${HENRY}') or child_id in ('${LEO}', '${HENRY}');
  delete from public.family_link_requests where asker_id in ('${LEO}', '${HENRY}') or asked_id in ('${LEO}', '${HENRY}');
  delete from public.family_link_declines where asker_id in ('${LEO}', '${HENRY}') or decliner_id in ('${LEO}', '${HENRY}');
  update public.profiles set is_unlisted = false where id = '${HENRY}';
  update public.organizations set directory_visibility = 'shared_groups' where name = '${ORG_NAME}';
  delete from public.member_without_account_adds where id = '${NOLA}';
  delete from auth.users where id = '${NOLA}';
`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    select '${NOLA}', g.org_id, g.id, 'Nola', 'Newell', p.id
    from public.groups g join public.profiles p on p.org_id = g.org_id and p.email = '${PERSONAS.leadsB.email}'
    where g.id = '${GROUP_B}';
  insert into auth.users (id, email) values ('${NOLA}', 'no-login-${NOLA}@no-login.invalid');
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
test.afterAll(() => runSql(CLEAR_SQL));

const family = (page: Page) => page.getByRole("region", { name: "Family" });
/** The Family card on My profile. */
const card = (page: Page) => page.getByRole("list", { name: "Family" });

/** Opens a person's entry in a group's directory, once the family links have been read, and returns what was read. */
async function openEntry(page: Page, group: string, name: string): Promise<unknown[]> {
  const read = page.waitForResponse((r) => r.url().includes("/rpc/visible_family_links") && r.request().method() !== "OPTIONS");
  await page.goto(`/g/${group}/directory`);
  await page.getByRole("main").getByRole("button", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  return (await read).json();
}

async function ask(page: Page, person: string, relationship: string) {
  await page.goto("/profile");
  await page.getByRole("button", { name: "Add family" }).click();
  const dialog = page.getByRole("dialog", { name: "Add family" });
  await dialog.getByLabel("Person").fill(person);
  await dialog.getByRole("button", { name: person }).click();
  await dialog.getByRole("button", { name: relationship }).click();
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe("before the other person accepts", () => {
  test.use({ persona: "twoGroups" });

  test("the asker's entry shows no family, and only the two of them know of the request", async ({ page, browser, baseURL }) => {
    await ask(page, henry.name, "My parent");
    await expect(card(page).getByText("Waiting for Henry to accept")).toBeVisible();
    const zoe = await openAs(browser, baseURL!, "leadsB");
    expect(await openEntry(zoe.page, GROUP_B, leo.name)).toEqual([]);
    await expect(family(zoe.page)).toHaveCount(0);
    await zoe.context.close();
  });
});

test.describe("the person asked", () => {
  test.use({ persona: "householdPrimary" });

  test("accepts, and the two show on each other's entries", async ({ page }) => {
    await page.goto("/profile");
    await expect(card(page).getByText(`${leo.name} says you are their parent.`)).toBeVisible();
    await page.getByRole("button", { name: `Accept ${leo.name}'s request` }).click();
    await expect(page.getByRole("button", { name: `Remove ${leo.name}` })).toBeVisible();
    await openEntry(page, GROUP_B, henry.name);
    await expect(family(page).getByRole("listitem")).toHaveCount(1);
    await expect(family(page).getByRole("button", { name: leo.name })).toBeVisible();
  });
});

test.describe("a member who sees both", () => {
  test.use({ persona: "oneGroup" });

  test("opens the parent's entry from the child's", async ({ page }) => {
    await openEntry(page, GROUP_B, leo.name);
    await expect(family(page).getByRole("listitem")).toHaveText([/Henry Mockingham.*Parent/]);
    await family(page).getByRole("button", { name: henry.name }).click();
    await expect(page.getByRole("heading", { name: henry.name })).toBeVisible();
    await expect(family(page).getByRole("button", { name: leo.name })).toBeVisible();
  });
});

test.describe("a member who sees one of the two", () => {
  test.use({ persona: "leadsC" });

  test("finds no family on that entry, and none in what the page read", async ({ page }) => {
    expect(await openEntry(page, GROUP_C, leo.name)).toEqual([]);
    await expect(family(page)).toHaveCount(0);
    await expect(page.getByText(henry.name)).toHaveCount(0);
  });
});

test.describe("while the parent hides their details", () => {
  test.beforeAll(() => runSql(`update public.profiles set is_unlisted = true where id = '${HENRY}';`));
  test.afterAll(() => runSql(`update public.profiles set is_unlisted = false where id = '${HENRY}';`));

  test.describe("a member of the same group", () => {
    test.use({ persona: "oneGroup" });

    test("sees no family on either entry", async ({ page }) => {
      expect(await openEntry(page, GROUP_B, leo.name)).toEqual([]);
      await expect(family(page)).toHaveCount(0);
      await openEntry(page, GROUP_B, henry.name);
      await expect(family(page)).toHaveCount(0);
    });
  });

  for (const persona of ["spouse", "admin"] as const) {
    test.describe(persona === "spouse" ? "someone in their household" : "a church admin", () => {
      test.use({ persona });

      test("still sees it", async ({ page }) => {
        expect(await openEntry(page, GROUP_B, leo.name)).toHaveLength(1);
        await expect(family(page).getByText(henry.name)).toBeVisible();
      });
    });
  }
});

test.describe("after a decline", () => {
  test.use({ persona: "householdPrimary" });

  test("the asker still reads that it waits, and the one who declined can ask back", async ({ page, browser, baseURL }) => {
    await page.goto("/profile");
    await page.getByRole("button", { name: `Remove ${leo.name}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText("No family added.")).toBeVisible();

    const child = await openAs(browser, baseURL!, "twoGroups");
    await ask(child.page, henry.name, "My parent");
    await page.reload();
    await page.getByRole("button", { name: `Decline ${leo.name}'s request` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Decline" }).click();
    await expect(page.getByText("No family added.")).toBeVisible();
    await child.page.reload();
    await expect(card(child.page).getByText("Waiting for Henry to accept")).toBeVisible();

    await ask(page, leo.name, "My child");
    await expect(page.getByRole("button", { name: `Remove ${leo.name}` })).toBeVisible();
    await child.page.reload();
    await expect(child.page.getByRole("button", { name: `Remove ${henry.name}` })).toBeVisible();
    await child.context.close();
  });
});

test.describe("a request to a member without an account", () => {
  test.use({ persona: "householdPrimary" });

  test("waits for a church admin, who accepts it; a leader is not shown it", async ({ page, browser, baseURL }) => {
    await ask(page, "Nola Newell", "My child");
    await expect(card(page).getByText("Waiting for a church admin to accept for Nola")).toBeVisible();

    const leader = await openAs(browser, baseURL!, "leadsB");
    await leader.page.goto("/admin/requests");
    await expect(leader.page).not.toHaveURL(/\/admin\/requests/);
    await leader.context.close();

    const admin = await openAs(browser, baseURL!, "admin");
    await admin.page.goto("/admin/requests");
    await expect(admin.page.getByRole("heading", { name: REQUESTS })).toBeVisible();
    await expect(admin.page.getByText(`${henry.name} says Nola Newell is their child.`)).toBeVisible();
    await admin.page.getByRole("button", { name: `Accept ${henry.name}'s request` }).click();
    await expect(admin.page.getByRole("heading", { name: REQUESTS })).toHaveCount(0);
    await admin.context.close();

    await page.reload();
    await expect(page.getByRole("button", { name: "Remove Nola Newell" })).toBeVisible();
  });
});
