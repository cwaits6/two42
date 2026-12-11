import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test as base, type APIRequestContext, type APIResponse, type Browser, type BrowserContext, type Page } from "@playwright/test";
import fixtureFile from "../records-providers/rock/recordings/rock-fixtures.json";
import {
  CHURCH_HOUSEHOLDS,
  CHURCH_NAME,
  CHURCH_PEOPLE,
  churchPerson,
  LINKED,
  LINKED_HOUSEHOLD,
} from "../records-providers/rock/scenario.mjs";
import { FAKE_KEYS, FAKE_PORT, fakeAddress, JOURNAL_FILE, REFRESH_PORT } from "../records-providers/fake-config.mjs";
import { PASSWORD } from "./personas";
import { requireRecordsSecret } from "./recordsSecret";

// The church the church records specs run in. It is built here, through the
// stack's own Postgres container, with people named for the fixtures of the
// Rock the recordings came from, so what two42 asks the fake server for never
// depends on who else is in the stack. Its connection, links and suggestions
// are never written here: each spec makes them through the app, which reads
// the fake server with the same code that reads a church's Rock.

export const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
export const ROCK_ADDRESS: string = fakeAddress("rock");
export const ROCK_KEYS: { read: string; write: string } = FAKE_KEYS;

export function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-q", "-At", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

export type ChurchPersonKey = "admin" | "husband" | "wife" | "stayed" | "moved" | "newHome" | "twin";

const id = (kind: number, n: number) => `0e2e0324-0000-4000-8000-${String(kind).padStart(4, "0")}${String(n).padStart(8, "0")}`;

export const CHURCH_ORG = id(0, 0);
// Everyone is in one group, so each sees the others in the directory.
const CHURCH_GROUP = id(4, 1);

type FixtureKey = keyof typeof fixtureFile.fixtures;
/** Rock's own id for a fixture, as the recordings name it. */
export function rockId(fixture: string): string {
  const found = fixtureFile.fixtures[fixture as FixtureKey] as Record<string, unknown> | undefined;
  const value = found?.personId ?? found?.familyId ?? found?.workflowTypeId;
  if (typeof value !== "number") throw new Error(`The recordings name no Rock id for ${fixture}.`);
  return String(value);
}

export interface ChurchPerson {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  name: string;
  fixture: string;
  household: string;
  birth: { month: number; day: number; year?: number };
}

/** A person of the church by their key in scenario.mjs. */
export function person(key: ChurchPersonKey): ChurchPerson {
  const found = churchPerson(key);
  return {
    id: id(1, CHURCH_PEOPLE.findIndex((p) => p.key === key) + 1),
    // A linked person signs in with the address Rock holds for them, which is one of the facts two42 matches on.
    email: found.links && found.email ? found.email : `${found.firstName}.${found.lastName}@example.test`.toLowerCase(),
    firstName: found.firstName,
    lastName: found.lastName,
    name: `${found.firstName} ${found.lastName}`,
    fixture: found.fixture,
    household: found.household,
    birth: found.birth,
  };
}

export const householdId = (name: string) => id(2, CHURCH_HOUSEHOLDS.indexOf(name) + 1);
const householdName = (name: string) => name[0].toUpperCase() + name.slice(1);

/** Removes the church and everything under it, its stored photos included, and anyone a spec added to it by address. */
export async function removeRecordsChurch(extraEmails: readonly string[] = []) {
  await removeChurchPhotos();
  const emails = [...CHURCH_PEOPLE.map((p) => person(p.key as ChurchPersonKey).email), ...extraEmails];
  const list = emails.map((email) => `'${email}'`).join(", ");
  // The church first: a church's last church admin can't be deleted while the church exists.
  sql(`delete from public.organizations where id = '${CHURCH_ORG}';
       delete from auth.users where email in (${list});
       delete from public.access_requests where email in (${list});`);
  signedIn.clear();
}

// Through the Storage API: deleting the rows alone would leave the files behind.
async function removeChurchPhotos() {
  const names = sql(`select name from storage.objects where bucket_id = 'avatars' and name like '${CHURCH_ORG}/%';`)
    .split("\n")
    .filter(Boolean);
  if (names.length === 0) return;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY to remove the church's stored photos.");
  const response = await fetch(`${url}/storage/v1/object/avatars`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${key}`, apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: names }),
  });
  if (!response.ok) throw new Error(`Removing the church's stored photos answered ${response.status}: ${await response.text()}`);
}

function userRow(userId: string, email: string, first: string, last: string) {
  return `
    insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
      values ('${CHURCH_ORG}', '${first} ${last}', '${email}', 'approved', 'member', now());
    insert into auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      created_at, updated_at, confirmation_token, recovery_token, email_change,
      email_change_token_new, email_change_token_current, email_change_confirm_status,
      phone_change, phone_change_token, raw_app_meta_data, raw_user_meta_data
    ) values (
      '${userId}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      '${email}', crypt('${PASSWORD}', gen_salt('bf', 10)), now(), now(), now(), '', '', '',
      '', '', 0, '', '',
      json_build_object('provider', 'email', 'providers', json_build_array('email'), 'org_id', '${CHURCH_ORG}'),
      '{"first_name": "${first}", "last_name": "${last}"}'
    );`;
}

/**
 * Builds the church afresh: its households, oldest first, and its people, each
 * with a sign-in and the birthday Rock holds, in the household and place
 * scenario.mjs gives them. Fails when the app has no records secret or the
 * fake server isn't answering.
 */
export async function createRecordsChurch() {
  requireRecordsSecret();
  await requireFakeServer();
  await removeRecordsChurch();
  const households = CHURCH_HOUSEHOLDS.map(
    (name: string, i: number) =>
      `('${householdId(name)}', '${CHURCH_ORG}', '${householdName(name)}', now() - interval '${CHURCH_HOUSEHOLDS.length - i} days')`,
  ).join(", ");
  const people = CHURCH_PEOPLE.map((entry) => {
    const p = person(entry.key as ChurchPersonKey);
    // Without a birthday two42 can't tell the two people in Rock who share the twin's name apart.
    const born = entry.links;
    return `${userRow(p.id, p.email, p.firstName, p.lastName)}
      update public.profiles
         set role = '${entry.role}', approved_at = now(), setup_completed = true,
             family_id = '${householdId(entry.household)}', relationship = '${entry.relationship}',
             first_name = '${p.firstName}', last_name = '${p.lastName}',
             birth_month = ${born ? p.birth.month : "null"}, birth_day = ${born ? p.birth.day : "null"},
             birth_year = ${born ? p.birth.year ?? "null" : "null"}
       where id = '${p.id}';`;
  }).join("\n");
  sql(`
    insert into public.organizations (id, name) values ('${CHURCH_ORG}', '${CHURCH_NAME}');
    insert into public.family_units (id, org_id, family_name, created_at) values ${households};
    ${people}
    insert into public.groups (id, org_id, name) values ('${CHURCH_GROUP}', '${CHURCH_ORG}', 'Fixture group');
    insert into public.group_members (org_id, group_id, profile_id, role)
      select org_id, '${CHURCH_GROUP}', id, case when role = 'admin' then 'leader' else 'member' end
        from public.profiles where org_id = '${CHURCH_ORG}';`);
}

/** Adds someone approved to join the church who hasn't finished setting up, and returns their sign-in. */
export function addNewcomer(newcomer: { firstName: string; lastName: string; email: string }) {
  const userId = id(3, 1);
  sql(`${userRow(userId, newcomer.email, newcomer.firstName, newcomer.lastName)}
    update public.profiles
       set role = 'member', approved_at = now(), setup_completed = false, family_id = null,
           first_name = '${newcomer.firstName}', last_name = '${newcomer.lastName}'
     where id = '${userId}';`);
  return { id: userId, email: newcomer.email };
}

async function requireFakeServer() {
  // Plain TCP is enough: the suite itself never speaks to the fake, the app does.
  const { connect } = await import("node:net");
  await new Promise<void>((resolve, reject) => {
    const socket = connect(FAKE_PORT, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve();
    });
    socket.once("error", () =>
      reject(new Error(`The fake records server isn't answering on 127.0.0.1:${FAKE_PORT}. Start it as playwright.config.ts does.`)));
  });
}

// ── The fake server's journal ────────────────────────────────────────────────

interface JournalEntry {
  provider: string | null;
  request: string;
  matched: string | null;
  status: number;
}

function journal(): JournalEntry[] {
  if (!existsSync(JOURNAL_FILE)) return [];
  return readFileSync(JOURNAL_FILE, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as JournalEntry);
}

/** Where the journal stands now; pass it to the two readers below. */
export const journalMark = () => journal().length;

/** The requests the app has made of the fake server since `mark`, as `METHOD /path`. */
export function requestsSince(mark: number): string[] {
  return journal().slice(mark).map((entry) => entry.request.split("?")[0]);
}

/** Fails, naming the method and path, when the app asked the fake server for something no recording answers. */
export function failOnUnrecorded(mark: number) {
  const unmatched = journal().slice(mark).filter((entry) => entry.matched === null);
  if (unmatched.length === 0) return;
  throw new Error(
    `two42 made ${unmatched.length} request${unmatched.length === 1 ? "" : "s"} no recording answers:\n` +
      unmatched.map((entry) => `  ${entry.request}`).join("\n") +
      "\nRecord again (e2e/records-providers/rock/README.md) if the request is right.",
  );
}

// ── Signing in ───────────────────────────────────────────────────────────────

const STATE_DIR = path.join(__dirname, "..", ".auth");
// Rebuilt with the church: a session outlives neither its person nor this worker.
const signedIn = new Map<string, string>();

async function storageStateFor(browser: Browser, baseURL: string, email: string) {
  const cached = signedIn.get(email);
  if (cached) return cached;
  const file = path.join(STATE_DIR, `records-${email.replace(/[^a-z0-9]+/gi, "_")}.json`);
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.locator("form").getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL((url) => url.pathname !== "/login");
    mkdirSync(STATE_DIR, { recursive: true });
    await context.storageState({ path: file });
  } finally {
    await context.close();
  }
  signedIn.set(email, file);
  return file;
}

/** A signed-in browser context for one of the church's people; close it when done. */
export async function openAsChurch(browser: Browser, baseURL: string, key: ChurchPersonKey): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL, storageState: await storageStateFor(browser, baseURL, person(key).email) });
  return { context, page: await context.newPage() };
}

type Options = {
  /** Which of the church's people the built-in page is signed in as; unset leaves it anonymous. */
  as: ChurchPersonKey | undefined;
};

export const test = base.extend<Options & { unrecorded: void }>({
  as: [undefined, { option: true }],
  // The page, not storageState: Playwright resolves storageState for a
  // beforeAll hook too, with the first test's person, before the hook has
  // built the church that person signs in to.
  page: async ({ page, browser, baseURL, as, viewport }, provide) => {
    if (!as || !baseURL) return provide(page);
    const context = await browser.newContext({
      baseURL,
      viewport,
      storageState: await storageStateFor(browser, baseURL, person(as).email),
    });
    try {
      await provide(await context.newPage());
    } finally {
      await context.close();
    }
  },
  // Every test in a church records spec fails on a request the fake server had no recording for.
  unrecorded: [
    async ({}, provide) => {
      const mark = journalMark();
      await provide();
      failOnUnrecorded(mark);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";

// ── What a church admin does, through the app's own routes ───────────────────

/**
 * Runs admin route calls and fails, naming the method and path, on any request
 * they made that no recording answers: a beforeAll runs outside the per-test
 * check, and the app turns the fake server's 501 into a generic records error.
 */
async function fromRecordings<T>(work: () => Promise<T>): Promise<T> {
  const mark = journalMark();
  let result: T;
  try {
    result = await work();
  } catch (error) {
    failOnUnrecorded(mark);
    throw error;
  }
  failOnUnrecorded(mark);
  return result;
}

async function ok(response: APIResponse) {
  if (!response.ok()) throw new Error(`${response.url()} answered ${response.status()}: ${await response.text()}`);
  return response;
}

/** Connects the church to the fake Rock with the read key, as the Connect form does. */
export async function connectRock(admin: APIRequestContext) {
  await fromRecordings(async () =>
    ok(await admin.put("/api/admin/church-records", { data: { provider: "rock", address: ROCK_ADDRESS, key: ROCK_KEYS.read } })),
  );
}

/**
 * Confirms every link two42 suggests that can be confirmed with others, as
 * Confirm all does, and returns the profile ids linked. two42 works the
 * suggestions out from what the fake Rock answers.
 */
export function linkSuggested(admin: APIRequestContext): Promise<string[]> {
  return fromRecordings(async () => {
    const listed = (await (await ok(await admin.get("/api/admin/church-records/links"))).json()) as {
      suggestions: { profileId: string; personId: string; confirmableInBulk: boolean }[];
    };
    const links = listed.suggestions.filter((s) => s.confirmableInBulk).map(({ profileId, personId }) => ({ profileId, personId }));
    await ok(await admin.post("/api/admin/church-records/links", { data: { links } }));
    return links.map((link) => link.profileId);
  });
}

export type FieldModes = Record<string, "off" | "member" | "locked">;

/** Saves which details two42 copies, as the What two42 copies card does. */
export async function saveFields(admin: APIRequestContext, fields: FieldModes) {
  await fromRecordings(async () => ok(await admin.put("/api/admin/church-records/copy", { data: { fields } })));
}

/**
 * A church admin's Refresh now. A person who couldn't be copied fails it: the
 * route still answers 200, and a beforeAll runs outside the unrecorded check.
 */
export function refreshNow(admin: APIRequestContext) {
  return fromRecordings(async () => {
    const counts = (await (await ok(await admin.post("/api/admin/church-records/refresh"))).json()) as Record<string, unknown>;
    if (counts.failed !== 0) throw new Error(`Refresh now couldn't copy everyone: ${JSON.stringify(counts)}`);
    return counts;
  });
}

/**
 * Runs the nightly refresh function, which the suite starts beside the stack,
 * with the stack's service key, and returns its summary. It refreshes every
 * connected church in the stack, so it refuses to run when any church but
 * this one is connected: that church's records server would be read and its
 * people's details changed, and nothing here would put them back.
 */
export async function runRefreshFunction() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("Set SUPABASE_SECRET_KEY to the stack's service key to call the refresh function.");
  const others = sql(`select count(*) from public.records_connections where org_id <> '${CHURCH_ORG}';`);
  if (others !== "0") {
    throw new Error(`${others} other connected church(es) in this stack would be refreshed too; disconnect them or use a stack of its own.`);
  }
  const response = await fetch(`http://127.0.0.1:${REFRESH_PORT}/`, { method: "POST", headers: { Authorization: `Bearer ${key}` } });
  const summary = (await response.json()) as { connected?: number; copied?: number; failed?: string[]; copyFailed?: string[] };
  if (!response.ok) throw new Error(`The refresh function answered ${response.status}: ${JSON.stringify(summary)}`);
  return summary;
}

/** The linked people's profile ids, in scenario.mjs's order. */
export const LINKED_PROFILES: string[] = (LINKED as ChurchPersonKey[]).map((key) => person(key).id);
export const LINKED_HOUSEHOLD_ID = householdId(LINKED_HOUSEHOLD.household);
