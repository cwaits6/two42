import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// Builds two Group B teams through the stack's own Postgres container and
// deletes them after, with Chloe's Manage teams, and puts the church's Messages
// switch back off. Neither is a serving role,
// takes requests or has sign-ups on, so only what is on its page opens it to
// people who are not on it.
//
// Class team is led by Leo and has Henry on it. Prayer team has nobody on it.
// Zoe leads the group, Chloe holds Manage teams, Isaac is on neither team, and
// the church admin is in the group with no role in it.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const TEAM = "b0000000-0000-0000-0000-0000000000f3";
const EMPTY_TEAM = "b0000000-0000-0000-0000-0000000000f4";
const NAME = "Class team";
const EMPTY_NAME = "Prayer team";
const DESCRIPTION = "Runs the class.";
const LEAD = PERSONAS.twoGroups;
const ON_TEAM = PERSONAS.householdPrimary;
const MANAGER = PERSONAS.spouse;

const TEAMS = `'${TEAM}', '${EMPTY_TEAM}'`;
const profileOf = (email: string) => `(select id from public.profiles where email = '${email}')`;

const churchMessages = (on: boolean) => `update public.organizations o set messages_enabled = ${on}
  from public.groups g where g.id = '${GROUP_B}' and o.id = g.org_id;`;

const DROP_SQL = `
  delete from public.teams where id in (${TEAMS});
  delete from public.group_member_permissions
    where group_id = '${GROUP_B}' and permission = 'teams' and profile_id = ${profileOf(MANAGER.email)};
`;

const SETUP_SQL = `
  ${DROP_SQL}
  ${churchMessages(true)}
  insert into public.teams (id, org_id, group_id, name, description)
    select v.id::uuid, g.org_id, g.id, v.name, v.about
    from public.groups g,
      (values ('${TEAM}', '${NAME}', '${DESCRIPTION}'), ('${EMPTY_TEAM}', '${EMPTY_NAME}', null)) v(id, name, about)
    where g.id = '${GROUP_B}';
  insert into public.team_members (org_id, team_id, profile_id, is_leader)
    select t.org_id, t.id, p.id, p.email = '${LEAD.email}'
    from public.teams t
    join public.profiles p on p.org_id = t.org_id
    where t.id = '${TEAM}' and p.email in ('${LEAD.email}', '${ON_TEAM.email}');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    select p.org_id, '${GROUP_B}', p.id, 'teams' from public.profiles p where p.email = '${MANAGER.email}';
`;

const CLEAR_SQL = `
  delete from public.team_pages where team_id in (${TEAMS});
  delete from public.team_page_items where team_id in (${TEAMS});
`;

const FILLED_SQL = `
  ${CLEAR_SQL}
  insert into public.team_pages (org_id, team_id, about)
    select org_id, id, E'We teach.\\n\\nThe plan is at https://plan.example.test/term.' from public.teams where id = '${TEAM}';
  insert into public.team_page_items (org_id, team_id, kind, title, url, position)
    select org_id, id, 'link', 'Slides', 'https://slides.example.test/1', 1 from public.teams where id = '${TEAM}';
`;

function psql(...args: string[]) {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", ...args],
    { stdio: ["ignore", "pipe", "inherit"] },
  ).toString().trim();
}
const runSql = (sql: string) => void psql("-c", sql);

test.beforeAll(() => runSql(SETUP_SQL));
test.afterAll(() => runSql(`${DROP_SQL} ${churchMessages(false)}`));

const HOME_PATH = `/g/${GROUP_B}/dashboard`;
const SERVING_PATH = `/g/${GROUP_B}/serving`;
const PAGE_PATH = `${SERVING_PATH}/${TEAM}`;
const EMPTY_PATH = `${SERVING_PATH}/${EMPTY_TEAM}`;
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];

const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\nstartxref\n0\n%%EOF",
);

const about = (page: Page) => page.getByRole("region", { name: "About", exact: true });
const files = (page: Page) => page.getByRole("region", { name: "Files and links" });
const titles = (page: Page) => files(page).getByRole("listitem");
const card = (page: Page, team: string) => page.getByRole("listitem").filter({ hasText: team });
const editing = (page: Page) =>
  page.getByRole("button", { name: /^(Edit About|Add link|Add PDF|More actions for .+)$/ });

async function pick(page: Page, title: string, action: string) {
  await files(page).getByRole("button", { name: `More actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

async function addPdf(page: Page, title: string, buffer: Buffer) {
  await files(page).getByRole("button", { name: "Add PDF" }).click();
  const dialog = page.getByRole("dialog", { name: "Add PDF" });
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("PDF").setInputFiles({ name: "leaflet.pdf", mimeType: "application/pdf", buffer });
  await dialog.getByRole("button", { name: "Add PDF" }).click();
  return dialog;
}

for (const viewport of WIDTHS) {
  test.describe(`at ${viewport.width}`, () => {
    test.use({ viewport });

    for (const [who, persona] of [
      ["the team's lead", "twoGroups"],
      ["the group's leader, on no team,", "leadsB"],
      ["a member with Manage teams", "spouse"],
    ] as const) {
      test.describe(who, () => {
        test.use({ persona });
        test.beforeAll(() => runSql(CLEAR_SQL));

        test("opens the empty page and adds the first things", async ({ page }) => {
          await page.goto(SERVING_PATH);
          await card(page, NAME).getByRole("link", { name: new RegExp(NAME) }).click();
          await expect(page).toHaveURL(new RegExp(`${PAGE_PATH}$`));
          await expect(files(page).getByText("No files or links yet.")).toBeVisible();

          await about(page).getByRole("button", { name: "Edit About" }).click();
          await about(page).getByRole("textbox").fill("We teach.\n\nThe plan is at https://plan.example.test/term.");
          await about(page).getByRole("button", { name: "Save" }).click();
          await expect(about(page).getByRole("link", { name: "https://plan.example.test/term" })).toBeVisible();
          await expect(about(page).getByRole("button", { name: "Edit About" })).toBeFocused();

          await files(page).getByRole("button", { name: "Add link" }).click();
          const dialog = page.getByRole("dialog", { name: "Add link" });
          await dialog.getByLabel("Title").fill("Slides");
          await dialog.getByLabel("Link").fill("https://slides.example.test/1");
          await dialog.getByRole("button", { name: "Add link" }).click();
          await expect(titles(page)).toHaveText(["Slides"]);
          await expect(files(page).getByRole("link", { name: "Slides" })).toHaveAttribute("href", "https://slides.example.test/1");
        });
      });
    }

    test.describe("the team's lead with a PDF", () => {
      test.use({ persona: "twoGroups" });
      test.beforeAll(() => runSql(FILLED_SQL));

      test("adds one, moves it, changes its title and keeps its file", async ({ page }) => {
        await page.goto(PAGE_PATH);
        await expect(await addPdf(page, "Leaflet", PDF)).toBeHidden();
        await expect(titles(page)).toHaveText(["Slides", "Leaflet"]);

        await pick(page, "Leaflet", "Move up");
        await expect(titles(page)).toHaveText(["Leaflet", "Slides"]);

        await pick(page, "Leaflet", "Edit title");
        const dialog = page.getByRole("dialog", { name: "Edit title" });
        await expect(dialog.getByRole("textbox")).toHaveCount(1);
        await dialog.getByLabel("Title").fill("Handout");
        await dialog.getByRole("button", { name: "Save" }).click();
        await expect(titles(page)).toHaveText(["Handout", "Slides"]);
        await page.reload();
        await expect(titles(page)).toHaveText(["Handout", "Slides"]);
      });

      test("cannot add a text file named .pdf", async ({ page }) => {
        await page.goto(PAGE_PATH);
        await expect(titles(page).first()).toBeVisible();
        const before = await titles(page).allTextContents();
        const dialog = await addPdf(page, "Notes", Buffer.from("Only text."));
        await expect(dialog.getByText("Choose a PDF.")).toBeVisible();
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await page.reload();
        await expect(titles(page)).toHaveText(before);
      });
    });

    test.describe("a member who is not on the team", () => {
      test.use({ persona: "oneGroup" });

      test("finds it from the menu, reads it and opens the PDF", async ({ page }) => {
        await page.goto(HOME_PATH);
        if (viewport.width >= 1024) {
          await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Serving", exact: true }).click();
        } else {
          await page.goto(SERVING_PATH);
        }
        await card(page, NAME).getByRole("link", { name: new RegExp(NAME) }).click();
        await expect(page.getByText(DESCRIPTION)).toBeVisible();
        await expect(about(page).getByText("We teach.")).toBeVisible();
        await expect(titles(page)).toHaveText(["Handout", "Slides"]);
        await expect(page.getByRole("region", { name: "Team members" }).getByText(LEAD.name)).toBeVisible();
        await expect(editing(page)).toHaveCount(0);
        await expect(page.getByText(/open dates?|sign up/i)).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Ask to join" })).toHaveCount(0);

        // Chromium downloads a PDF here instead of showing it, so the address the tap asked for is opened.
        const signed = page.waitForResponse((r) => r.url().includes("/object/sign/team-files/") && r.request().method() === "POST");
        await files(page).getByRole("button", { name: "Handout" }).click();
        const answer = await signed;
        const { signedURL } = (await answer.json()) as { signedURL: string };
        const file = await page.request.get(`${answer.url().split("/object/")[0]}${signedURL}`);
        expect(file.headers()["content-type"]).toBe("application/pdf");
        expect((await file.body()).equals(PDF)).toBe(true);
      });
    });

    for (const [who, persona] of [
      ["a person on the team", "householdPrimary"],
      ["a church admin with no role in the group", "admin"],
    ] as const) {
      test.describe(who, () => {
        test.use({ persona });

        test("reads the page and can change nothing", async ({ page }) => {
          await page.goto(PAGE_PATH);
          await expect(about(page).getByText("We teach.")).toBeVisible();
          await expect(titles(page)).toHaveText(["Handout", "Slides"]);
          await expect(editing(page)).toHaveCount(0);
        });
      });
    }

    test.describe("a person who is not in the group", () => {
      test.use({ persona: "leadsC" });

      test("is refused the PDF's address and the page's text", async ({ page }) => {
        const key = psql("-At", "-c", `select org_id || '/teams/' || team_id || '/' || id || '.pdf' from public.team_page_items where team_id = '${TEAM}' and kind = 'pdf';`);
        // The browser's own calls carry the address and the session the refused ones are made with.
        const own = page.waitForRequest((r) => r.url().includes("/rest/v1/") && !!r.headers().authorization);
        await page.goto(`/g/${"c0000000-0000-0000-0000-00000000000c"}/dashboard`);
        const request = await own;
        const api = new URL(request.url()).origin;
        const headers = { apikey: request.headers().apikey, authorization: request.headers().authorization };
        const refused = await page.request.post(`${api}/storage/v1/object/sign/team-files/${key}`, { headers, data: { expiresIn: 60 } });
        expect(refused.ok()).toBe(false);
        for (const table of ["team_pages", "team_page_items"]) {
          const read = await page.request.get(`${api}/rest/v1/${table}?select=team_id&team_id=eq.${TEAM}`, { headers });
          expect(await read.json()).toEqual([]);
        }
      });
    });

    test.describe("a team with nothing on its page", () => {
      test.beforeAll(() => runSql(FILLED_SQL));

      test.describe("the team's lead", () => {
        test.use({ persona: "twoGroups" });

        test("deletes the last item and clears About", async ({ page }) => {
          await page.goto(PAGE_PATH);
          await pick(page, "Slides", "Delete");
          const question = page.getByRole("dialog", { name: "Delete Slides?" });
          await question.getByRole("button", { name: "Delete" }).click();
          await expect(files(page).getByText("No files or links yet.")).toBeVisible();
          await about(page).getByRole("button", { name: "Edit About" }).click();
          await about(page).getByRole("textbox").fill("");
          await about(page).getByRole("button", { name: "Save" }).click();
          await expect(about(page).getByText("We teach.")).toHaveCount(0);
        });
      });

      test.describe("a member who is not on it", () => {
        test.use({ persona: "oneGroup" });

        test("is no longer shown it and cannot open it", async ({ page }) => {
          await page.goto(SERVING_PATH);
          await expect(page.getByRole("heading", { name: "Serving", exact: true })).toBeVisible();
          await expect(page.getByText(NAME)).toHaveCount(0);
          for (const path of [PAGE_PATH, EMPTY_PATH]) {
            await page.goto(path);
            await expect(page).toHaveURL(new RegExp(`${SERVING_PATH}$`));
          }
        });
      });

      test.describe("a person on it", () => {
        test.use({ persona: "householdPrimary" });

        test("still opens it, with Team chat and no empty section", async ({ page }) => {
          await page.goto(PAGE_PATH);
          await expect(page.getByRole("region", { name: "Team members" })).toBeVisible();
          await expect(page.getByRole("region", { name: "Team chat" })).toBeVisible();
          await expect(about(page)).toHaveCount(0);
          await expect(files(page)).toHaveCount(0);
        });
      });
    });
  });
}
