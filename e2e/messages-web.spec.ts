import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, openAs, test } from "./fixtures/auth";
import { GROUP_B, GROUP_C } from "./fixtures/personas";

// The seed leaves Messages off and has no team lead. Both hooks turn the
// church's switch on, put one unread row in Group B's chat and build a Group B
// team (Leo as its lead, Henry as a member) through the stack's own Postgres
// container; afterAll puts the seed's values back whatever happens between.
// Nothing here writes a message: the unread row is a sequence number.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const TEAM_ID = "b0000000-0000-0000-0000-0000000000fa";
const TEAM_NAME = "Welcome team";
const ZOE = "a0000000-0000-0000-0000-000000000116";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const WIDTHS = [
  ["a phone", PHONE],
  ["a computer", DESKTOP],
] as const;

const DROP_TEAM_SQL = `
  delete from public.serving_team_settings where team_id = '${TEAM_ID}';
  delete from public.teams where id = '${TEAM_ID}';
`;

const churchSwitch = (on: boolean) => `update public.organizations o set messages_enabled = ${on}
  from public.groups g where g.id = '${GROUP_B}' and o.id = g.org_id;`;

const groupChatUnread = (seq: number) =>
  `update public.conversations set last_seq = ${seq} where kind = 'group' and group_id = '${GROUP_B}';`;

const SWITCHES_ON_SQL = `
  update public.group_settings set chat_enabled = true where group_id in ('${GROUP_B}', '${GROUP_C}');
  update public.teams set chat_enabled = true where id = '${TEAM_ID}';
`;

const SETUP_SQL = `
  ${DROP_TEAM_SQL}
  insert into public.teams (id, org_id, group_id, name, is_serving_role)
    select '${TEAM_ID}', g.org_id, g.id, '${TEAM_NAME}', true
    from public.groups g where g.id = '${GROUP_B}';
  insert into public.serving_team_settings (org_id, team_id, enabled)
    select t.org_id, t.id, true from public.teams t where t.id = '${TEAM_ID}';
  insert into public.team_members (org_id, team_id, profile_id, is_leader)
    select t.org_id, t.id, p.id, (p.first_name, p.last_name) = ('Leo', 'Loremsworth')
    from public.teams t
    join public.profiles p on p.org_id = t.org_id
    where t.id = '${TEAM_ID}'
      and (p.first_name, p.last_name) in (('Leo', 'Loremsworth'), ('Henry', 'Mockingham'));
  ${SWITCHES_ON_SQL}
  ${churchSwitch(true)}
  ${groupChatUnread(1)}
`;

const RESTORE_SQL = `
  ${churchSwitch(false)}
  ${groupChatUnread(0)}
  ${SWITCHES_ON_SQL}
  ${DROP_TEAM_SQL}
`;

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-At", "-c", sql],
    { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" },
  ).trim();
}

/** The stored switch; a group that has saved no settings has its chat on. */
const groupChatStored = () =>
  psql(`select coalesce((select chat_enabled from public.group_settings where group_id = '${GROUP_B}'), true);`);
const teamChatStored = () => psql(`select chat_enabled from public.teams where id = '${TEAM_ID}';`);

test.beforeAll(() => void psql(SETUP_SQL));
test.afterAll(() => void psql(RESTORE_SQL));

const HOME_B = `/g/${GROUP_B}/dashboard`;
const DETAILS_B = `/g/${GROUP_B}/settings/details`;
const TEAM_PATH = `/g/${GROUP_B}/serving/${TEAM_ID}`;
const PERSON = `/directory/families?person=${ZOE}`;
const COPY =
  "Messages is in the two42 iPhone app. Your messages are end-to-end encrypted: only the people in each chat can read them, not your church and not two42.";

const UNREAD = /^Messages ?, 1 unread$/;

const groupChat = (page: Page) => page.getByRole("region", { name: "Group chat" });
const teamChat = (page: Page) => page.getByRole("region", { name: "Team chat" });

/** The Messages row in the page list: in the sidebar on a computer, in the Menu drawer on a phone. */
async function menuRow(page: Page, phone: boolean) {
  if (phone) await page.getByRole("banner").getByRole("button", { name: "Menu" }).click();
  const list = phone ? page.getByRole("dialog", { name: "Menu" }) : page;
  return list.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Messages/ });
}

for (const [device, viewport] of WIDTHS) {
  const phone = viewport === PHONE;

  test.describe(`a member of Group B with Messages on, on ${device}`, () => {
    test.use({ persona: "oneGroup", viewport });

    test("has Messages in the menu with the count of conversations with something new", async ({ page }) => {
      await page.goto(HOME_B);
      if (phone) {
        await expect(page.getByRole("banner").getByRole("link", { name: UNREAD })).toBeVisible();
      }
      await expect(await menuRow(page, phone)).toHaveAccessibleName(UNREAD);
    });

    test("opens the Messages page, which says it is in the app and states the count", async ({ page }) => {
      expect((await page.goto("/messages"))?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Messages", level: 1 })).toBeVisible();
      await expect(page.getByText(COPY)).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "new messages" })).toHaveText(
        "1 conversation has new messages.",
      );
      await expect(page.getByRole("heading", { name: "Get the app" })).toBeVisible();
      await expect(page.getByText("The two42 iPhone app is coming soon.")).toBeVisible();
      await expect(page.getByText("The Android app is coming soon.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Google Play" })).toHaveCount(0);
    });

    test("is offered Message on a person, which names only that person and lands on the Messages page", async ({ page }) => {
      await page.goto(PERSON);
      const message = page.getByRole("link", { name: "Message", exact: true });
      await expect(message).toHaveAttribute("href", `/messages?with=${ZOE}`);
      await message.click();
      await expect(page.getByText(COPY)).toBeVisible();
    });

    test("is offered the group's chat on its Home", async ({ page }) => {
      await page.goto(HOME_B);
      await expect(groupChat(page).getByRole("link", { name: "Open in the app" })).toHaveAttribute(
        "href",
        `/messages?group=${GROUP_B}`,
      );
    });
  });

  test.describe(`the group's leader, on ${device}`, () => {
    test.use({ persona: "leadsB", viewport });

    test("turns the group's chat off and on, and its members lose and get back the entry", async ({ page, browser, baseURL }) => {
      const save = async () => {
        await page.getByRole("button", { name: "Save changes" }).click();
        await expect(page.getByText("Group saved.")).toBeVisible();
      };
      const member = await openAs(browser, baseURL!, "oneGroup");
      try {
        await page.goto(DETAILS_B);
        const chat = page.getByRole("switch", { name: "Group chat" });
        await expect(chat).toBeChecked();
        await expect(page.getByText("New members see messages from when they joined.")).toBeVisible();

        await chat.click();
        await save();
        expect(groupChatStored()).toBe("f");
        await member.page.goto(HOME_B);
        await expect(member.page.getByRole("heading", { name: /^Good / })).toBeVisible();
        await expect(groupChat(member.page)).toHaveCount(0);

        await page.reload();
        await expect(chat).not.toBeChecked();
        await chat.click();
        await save();
        expect(groupChatStored()).toBe("t");
        await member.page.reload();
        await expect(groupChat(member.page)).toBeVisible();
      } finally {
        await member.context.close();
      }
    });
  });

  test.describe(`the team's lead, on ${device}`, () => {
    test.use({ persona: "twoGroups", viewport });

    test("turns the team's chat off and on in Team settings, and the team's members lose and get back the entry", async ({ page }) => {
      const set = async (on: boolean) => {
        await page.getByRole("button", { name: "Team settings" }).click();
        const dialog = page.getByRole("dialog", { name: "Team settings" });
        const chat = dialog.getByRole("switch", { name: "Team chat" });
        await expect(chat).toBeChecked({ checked: !on });
        await expect(dialog.getByText("New members see messages from when they joined.")).toBeVisible();
        await chat.click();
        await dialog.getByRole("button", { name: "Save settings" }).click();
        await expect(page.getByText("Team settings saved.")).toBeVisible();
        await expect(dialog).toHaveCount(0);
      };

      await page.goto(TEAM_PATH);
      await expect(teamChat(page).getByRole("link", { name: "Open in the app" })).toHaveAttribute(
        "href",
        `/messages?team=${TEAM_ID}`,
      );

      await set(false);
      expect(teamChatStored()).toBe("f");
      await expect(teamChat(page)).toHaveCount(0);

      await set(true);
      expect(teamChatStored()).toBe("t");
      await expect(teamChat(page)).toBeVisible();
    });
  });
}

test.describe("the group's leader, in Group settings", () => {
  test.use({ persona: "leadsB" });

  test("turns the team's chat off and on from Edit team", async ({ page }) => {
    const set = async (on: boolean) => {
      await page.getByRole("button", { name: `Edit ${TEAM_NAME}` }).click();
      const dialog = page.getByRole("dialog");
      const chat = dialog.getByRole("switch", { name: "Team chat" });
      await expect(chat).toBeChecked({ checked: !on });
      await chat.click();
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Team updated.")).toBeVisible();
      await expect(dialog).toHaveCount(0);
      expect(teamChatStored()).toBe(on ? "t" : "f");
    };
    await page.goto(`/g/${GROUP_B}/settings/teams`);
    await set(false);
    await set(true);
  });
});

test.describe("a member of the team who is not its lead", () => {
  test.use({ persona: "householdPrimary" });

  test("sees the team's chat and no switch for it", async ({ page }) => {
    await page.goto(TEAM_PATH);
    await expect(teamChat(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Team settings" })).toHaveCount(0);
    await expect(page.getByRole("switch", { name: "Team chat" })).toHaveCount(0);
  });

  test("with signups off, still opens the team's page and finds its chat there and on the group's Home", async ({ page }) => {
    const signups = (on: boolean) =>
      psql(`update public.serving_team_settings set enabled = ${on} where team_id = '${TEAM_ID}';`);
    signups(false);
    try {
      await page.goto(TEAM_PATH);
      await expect(page.getByRole("heading", { name: TEAM_NAME })).toBeVisible();
      await expect(teamChat(page)).toBeVisible();

      await page.goto(HOME_B);
      const entry = page.getByRole("region", { name: `Team chat: ${TEAM_NAME}` });
      await expect(entry.getByRole("link", { name: "Open in the app" })).toHaveAttribute(
        "href",
        `/messages?team=${TEAM_ID}`,
      );
    } finally {
      signups(true);
    }
  });
});

test.describe("a member of the group who is not on the team and does not lead the group", () => {
  test.use({ persona: "oneGroup" });

  test("sees no team chat and no switch for either chat", async ({ page }) => {
    await page.goto(TEAM_PATH);
    await expect(page.getByRole("heading", { name: TEAM_NAME })).toBeVisible();
    await expect(teamChat(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Team settings" })).toHaveCount(0);

    // Details is the leader's; anyone else is sent back to the group's Home.
    await page.goto(DETAILS_B);
    await expect(page).toHaveURL(new RegExp(`${HOME_B}$`));
    await expect(page.getByRole("switch", { name: "Group chat" })).toHaveCount(0);
  });
});

test.describe("a member of another group", () => {
  test.use({ persona: "leadsC" });

  test("sees no chat entry for the group or its team and can't reach either switch", async ({ page }) => {
    // Control: their own group's chat is offered, so the absences below are the boundary.
    await page.goto(`/g/${GROUP_C}/dashboard`);
    await expect(groupChat(page).getByRole("link", { name: "Open in the app" })).toHaveAttribute(
      "href",
      `/messages?group=${GROUP_C}`,
    );
    await expect(page.locator(`a[href*="${GROUP_B}"]`)).toHaveCount(0);

    for (const route of [HOME_B, DETAILS_B, TEAM_PATH, `/g/${GROUP_B}/settings/teams`]) {
      expect((await page.goto(route))?.status(), route).toBe(404);
      await expect(groupChat(page)).toHaveCount(0);
      await expect(teamChat(page)).toHaveCount(0);
      await expect(page.getByRole("switch")).toHaveCount(0);
    }
    expect(groupChatStored()).toBe("t");
    expect(teamChatStored()).toBe("t");
  });

  test("counts nothing from a chat they are not in", async ({ page }) => {
    await page.goto("/messages");
    await expect(page.getByRole("status").filter({ hasText: "new messages" })).toHaveText("No new messages.");
    await expect(await menuRow(page, false)).toHaveAccessibleName("Messages");
  });
});

// Last, so every test above runs with the church's switch on.
test.describe("with the church's Messages switch off", () => {
  test.beforeAll(() => void psql(churchSwitch(false)));

  for (const [device, viewport] of WIDTHS) {
    test.describe(`a member, on ${device}`, () => {
      test.use({ persona: "oneGroup", viewport });

      test("has no Messages in the menu, no Message on a person and no group chat, and /messages is not found", async ({ page }) => {
        await page.goto(HOME_B);
        await expect(page.getByRole("heading", { name: /^Good / })).toBeVisible();
        await expect(groupChat(page)).toHaveCount(0);
        await expect(page.getByRole("banner").getByRole("link", { name: /^Messages/ })).toHaveCount(0);
        await expect(await menuRow(page, viewport === PHONE)).toHaveCount(0);

        await page.goto(PERSON);
        await expect(page.getByRole("heading", { name: "Zoe Dummyfield" })).toBeVisible();
        await expect(page.getByRole("link", { name: "Message", exact: true })).toHaveCount(0);

        expect((await page.goto("/messages"))?.status()).toBe(404);
        await expect(page.getByText(COPY)).toHaveCount(0);
      });
    });
  }

  test.describe("the group's leader", () => {
    test.use({ persona: "leadsB" });

    test("is offered no Group chat switch", async ({ page }) => {
      await page.goto(DETAILS_B);
      await expect(page.getByRole("switch", { name: "Supper club" })).toBeVisible();
      await expect(page.getByRole("switch", { name: "Group chat" })).toHaveCount(0);
    });
  });

  test.describe("the team's lead", () => {
    test.use({ persona: "twoGroups" });

    test("is offered no Team chat entry or switch", async ({ page }) => {
      await page.goto(TEAM_PATH);
      await expect(teamChat(page)).toHaveCount(0);
      await page.getByRole("button", { name: "Team settings" }).click();
      const dialog = page.getByRole("dialog", { name: "Team settings" });
      await expect(dialog.getByRole("switch", { name: "People can sign up" })).toBeVisible();
      await expect(dialog.getByRole("switch", { name: "Team chat" })).toHaveCount(0);
    });
  });
});
