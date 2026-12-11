// Records what a seeded Rock answers two42. It makes the calls in
// scenario.mjs with two42's own Rock code, through a fetch that writes down
// each request and reply, and keeps only what is the test church's: no key, no
// header, and no row that isn't a fixture's. The Playwright suite's fake
// server replays the result.
//
// Like the seed, it only ever talks to a Rock on this machine.
//
// Reads rock-seed.json in RUNNER_TEMP, which the check wrote. Writes
// rock-recordings/ there: one file per Rock controller, the fixture file
// beside them, and summary.md for the run's summary.
import "../two42-code.mjs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { MANIFEST_FILE, OUTPUT_FILE } from "./check-rock.mjs";
import { assertLoopback, requiredEnv } from "./rock-rest.mjs";
import { CALLS, CHURCH_PEOPLE, LINKED } from "./scenario.mjs";

const { checkConnection, definedValueIds, peopleByIds, peopleByLastName } = await import("@/supabase/functions/_shared/rock-client.ts");
const { COPY_SOURCES } = await import("@/supabase/functions/_shared/records-providers.ts");
const { rockCopySource } = await import("@/supabase/functions/_shared/rock-copy.ts");
const { rockHouseholdSource } = await import("@/supabase/functions/_shared/rock-households.ts");
const { rockLiveSource } = await import("@/lib/integrations/rock/live.ts");
const { rockIntake } = await import("@/lib/integrations/rock/intake.ts");

export const RECORDINGS_FOLDER = "rock-recordings";
const KEY_HEADER = "authorization-token";
// As two42's refresh batches them.
const FAMILIES_PER_READ = 50;
const PHOTO_EDGE = 400;

const FILE_OF = [
  [/^\/api\/People$/, "people"],
  [/^\/api\/PhoneNumbers$/, "phone-numbers"],
  [/^\/api\/DefinedValues$/, "defined-values"],
  [/^\/api\/Groups$/, "groups"],
  [/^\/api\/GroupMembers$/, "group-members"],
  [/^\/api\/Locations$/, "locations"],
  [/^\/api\/WorkflowTypes$/, "workflow-types"],
  [/^\/api\/Workflows\/WorkflowEntry\/\d+$/, "workflow-entry"],
  [/^\/GetImage\.ashx$/, "photos"],
];

function fileOf(path) {
  const found = FILE_OF.find(([pattern]) => pattern.test(path));
  if (!found) throw new Error(`The recorder has no file for ${path}; two42 isn't known to ask for it.`);
  return found[1];
}

/** Rock's ids for the test church, by what kind of row carries them. */
function fixtureIds(manifest) {
  const ids = { people: new Set(), families: new Set(), locations: new Set(), workflowTypes: new Set() };
  for (const fixture of Object.values(manifest.fixtures)) {
    if (fixture.personId) ids.people.add(fixture.personId);
    if (fixture.familyId) ids.families.add(fixture.familyId);
    if (fixture.locationId) ids.locations.add(fixture.locationId);
    if (fixture.workflowTypeId) ids.workflowTypes.add(fixture.workflowTypeId);
  }
  return ids;
}

/**
 * Whether a row of a list is the test church's. Rock's defined values are its
 * own lookup lists, the same in every install, and name nobody. A row that
 * carries only a time names nobody either. Everything else must be a
 * fixture's by the id it carries, so a row of Rock's sample data, or one that
 * can't be told apart from it, is dropped.
 */
function isFixtureRow(path, row, ids) {
  if (typeof row !== "object" || row === null) return false;
  const names = Object.keys(row);
  if (path === "/api/DefinedValues") return true;
  if (names.length > 0 && names.every((name) => name === "ModifiedDateTime")) return true;
  if (path === "/api/People") return ids.people.has(row.Id);
  if (path === "/api/PhoneNumbers") return ids.people.has(row.PersonId);
  if (path === "/api/Groups") return ids.families.has(row.Id);
  if (path === "/api/GroupMembers") return ids.families.has(row.GroupId) && ids.people.has(row.PersonId);
  if (path === "/api/Locations") return ids.locations.has(row.Id);
  if (path === "/api/WorkflowTypes") return ids.workflowTypes.has(row.Id);
  return false;
}

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** A fetch that reaches only this machine's Rock and keeps each request with its reply. */
function recordingFetch({ baseUrl, keys, ids, fetcher }) {
  const exchanges = new Map();
  let op = "";
  let count = 0;
  const roleOf = (key) => (key === null ? "none" : key === keys.read ? "read" : key === keys.write ? "write" : "wrong");

  async function recorded(url, init = {}) {
    assertLoopback(String(url));
    const target = new URL(String(url));
    const method = (init.method ?? "GET").toUpperCase();
    const response = await fetcher(target, init);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") ?? "";
    const path = target.pathname;
    const exchange = {
      name: `${op}-${++count}`,
      key: roleOf(new Headers(init.headers).get(KEY_HEADER)),
      method,
      path,
      query: Object.fromEntries(target.searchParams),
      status: response.status,
      contentType,
    };
    const file = fileOf(path);
    // What two42 is handed: the reply as it is kept, so a list Rock pages
    // through its sample data is walked here exactly as the replay walks it.
    let kept = bytes;
    if (contentType.startsWith("image/")) exchange.base64 = Buffer.from(bytes).toString("base64");
    else {
      const text = new TextDecoder().decode(bytes);
      const parsed = contentType.includes("json") ? parseJson(text) : { ok: false };
      if (!parsed.ok) exchange.text = text;
      else if (Array.isArray(parsed.value)) {
        exchange.json = parsed.value.filter((row) => isFixtureRow(path, row, ids));
        exchange.dropped = parsed.value.length - exchange.json.length;
        kept = new TextEncoder().encode(JSON.stringify(exchange.json));
      } else exchange.json = parsed.value;
    }
    // The first reply to a request is the one kept: the same request is the same recording.
    const id = `${exchange.key} ${method} ${path} ${JSON.stringify(Object.entries(exchange.query).sort())}`;
    if (!exchanges.has(id)) exchanges.set(id, { file, exchange });
    return new Response(response.status === 204 || response.status === 304 ? null : kept, {
      status: response.status,
      headers: contentType ? { "content-type": contentType } : {},
    });
  }

  return {
    fetch: recorded,
    during(name) {
      op = name;
      count = 0;
    },
    exchanges: () => [...exchanges.values()],
    root: baseUrl,
  };
}

/** Records every call in scenario.mjs and returns the files to write, by name. */
export async function record({ baseUrl, keys, manifest, fetcher = fetch, calls = CALLS }) {
  assertLoopback(baseUrl);
  const ids = fixtureIds(manifest);
  const recorder = recordingFetch({ baseUrl, keys, ids, fetcher });
  const read = { baseUrl, key: keys.read };
  const write = { baseUrl, key: keys.write };
  const copy = { ...rockCopySource(recorder.fetch), households: rockHouseholdSource(recorder.fetch) };
  const live = rockLiveSource(recorder.fetch);
  const intake = rockIntake(recorder.fetch);
  if (Object.keys(copy).join() !== Object.keys(COPY_SOURCES.rock).join()) {
    throw new Error("The refresh's Rock source has a part the recorder doesn't record.");
  }

  const personId = (fixture) => String(manifest.fixtures[fixture].personId);
  const familyId = (fixture) => String(manifest.fixtures[fixture].familyId);
  const profile = (key) => CHURCH_PEOPLE.find((p) => p.key === key);
  const linkedIds = LINKED.map((key) => personId(profile(key).fixture));
  const photos = new Map();
  let cursor = null;

  // One run of two42's refresh for the church, following records-refresh.ts:
  // who is due is worked out from Rock's own answers, as the refresh does.
  async function refresh(call) {
    const presence = await copy.presence(read, linkedIds);
    const changes = await copy.changedSince(read, call.first ? null : cursor);
    if (call.copies) {
      const changed = new Set(changes.ids);
      const due = LINKED.filter((key) => {
        const id = personId(profile(key).fixture);
        return presence.get(id) === "active" && (call.first || changed.has(id));
      });
      // The anniversary is read from every linked spouse of a due person's household.
      const households = new Set(due.map((key) => profile(key).household));
      const spouses = call.anniversary
        ? LINKED.filter((key) => households.has(profile(key).household) && ["primary", "spouse"].includes(profile(key).relationship))
        : [];
      const wanted = [...new Set([...due, ...spouses])].map((key) => personId(profile(key).fixture));
      if (due.length > 0) await copy.peopleForCopy(read, wanted);
    }
    cursor = changes.cursor;
    const familyOf = await copy.households.familyOf(read, linkedIds);
    const families = [...new Set([...familyOf.values(), ...call.households.map(familyId)])].sort();
    for (let i = 0; i < families.length; i += FAMILIES_PER_READ) {
      const found = await copy.households.families(read, families.slice(i, i + FAMILIES_PER_READ), { children: call.children });
      for (const family of found) for (const child of family.children) if (child.photo) photos.set(child.id, child.photo);
    }
  }

  const problems = [];
  for (const call of calls) {
    recorder.during(call.name ?? call.op);
    if (call.op === "connect") await checkConnection(read, recorder.fetch);
    else if (call.op === "suggest") {
      await peopleByLastName(read, await definedValueIds(read, recorder.fetch), call.lastNames, recorder.fetch);
    } else if (call.op === "confirm") {
      await definedValueIds(read, recorder.fetch);
      await peopleByIds(read, call.people.map((fixture) => Number(personId(fixture))), recorder.fetch);
    } else if (call.op === "refresh") await refresh(call);
    else if (call.op === "photos") {
      for (const fixture of call.people) {
        const token = photos.get(personId(fixture));
        if (!token) problems.push(`${fixture}: Rock named no photo, so none was recorded`);
        else if (!(await copy.photo(read, token, PHOTO_EDGE))) problems.push(`${fixture}: Rock's photo wasn't a JPEG two42 keeps`);
      }
    } else if (call.op === "live") {
      await live.details(read, {
        people: call.people.map((key) => personId(profile(key).fixture)),
        families: call.families.map(familyId),
      });
    } else if (call.op === "destinations") {
      const found = await intake.destinations(write);
      if (!found.some((d) => d.id === String(manifest.workflowTypeId))) problems.push("the write key's list doesn't name the test workflow type");
    } else if (call.op === "checkDestination") await intake.checkDestination(write, String(manifest.workflowTypeId));
    else if (call.op === "send") {
      const { firstName, lastName, email, phoneSent } = call.person;
      await intake.submitNewPerson(write, String(manifest.workflowTypeId), { firstName, lastName, email, phone: phoneSent });
    } else if (call.op === "wrongKey") {
      // Not a key of this Rock, and nothing like one of the run's.
      await checkConnection({ baseUrl, key: "two42-recorder-wrong-key" }, recorder.fetch).then(
        () => problems.push("Rock accepted a key it was never given"),
        // Only a refusal by every controller is a wrong-key reply; a 404 or an outage must not be recorded as one.
        (error) => {
          if (error?.kind !== "unauthorized" || error.missing?.length) {
            problems.push(`the wrong key wasn't refused by every controller (${error?.message ?? error})`);
          }
        },
      );
    } else throw new Error(`The recorder doesn't know the call ${call.op}.`);
  }

  const files = {};
  let dropped = 0;
  for (const { file, exchange } of recorder.exchanges()) {
    if (exchange.status >= 500) problems.push(`${exchange.method} ${exchange.path} answered ${exchange.status}`);
    if (exchange.key !== "wrong" && [401, 403].includes(exchange.status)) problems.push(`${exchange.method} ${exchange.path} was refused`);
    dropped += exchange.dropped ?? 0;
    (files[file] ??= { provider: "rock", rockVersion: manifest.rockVersion, fingerprint: manifest.fingerprint, exchanges: [] }).exchanges.push(exchange);
  }
  const written = Object.fromEntries(Object.entries(files).map(([name, content]) => [`${name}.json`, JSON.stringify(content, null, 2) + "\n"]));
  const published = Object.fromEntries(Object.entries(manifest).filter(([name]) => name !== "baseUrl"));
  written[MANIFEST_FILE] = JSON.stringify(published, null, 2) + "\n";

  // Nothing that identifies the run may be in a file that gets committed.
  const secrets = [...Object.values(keys), baseUrl, new URL(baseUrl).host, hostname()].filter((s) => s && s.length >= 4);
  for (const [name, content] of Object.entries(written)) {
    for (const secret of secrets) {
      if (content.toLowerCase().includes(secret.toLowerCase())) throw new Error(`${name} holds a key or this machine's address; nothing was written.`);
    }
  }
  const counts = Object.entries(files).map(([name, content]) => ({ file: `${name}.json`, exchanges: content.exchanges.length }));
  return { written, problems, counts, dropped };
}

function summary({ counts, dropped, problems }, manifest) {
  const total = counts.reduce((sum, c) => sum + c.exchanges, 0);
  const lines = [
    "",
    "## Recordings",
    "",
    `${total} requests two42 makes, recorded from Rock ${manifest.rockVersion} with the test church whose fingerprint is \`${manifest.fingerprint}\`. ${dropped} rows that aren't the test church's were dropped. No key or header is kept.`,
    "",
    "| File | Requests |",
    "|---|---|",
    ...counts.map((c) => `| ${c.file} | ${c.exchanges} |`),
  ];
  if (problems.length) lines.push("", "### Not as expected", "", ...problems.map((p) => `- ${p}`));
  return lines.join("\n") + "\n";
}

if (import.meta.main) {
  const folder = requiredEnv("RUNNER_TEMP");
  const seeded = JSON.parse(await readFile(join(folder, OUTPUT_FILE), "utf8"));
  const { keys, ...manifest } = seeded;
  const result = await record({
    baseUrl: seeded.baseUrl,
    keys: { read: keys.read, write: keys.write, admin: process.env.ROCK_PROOF_API_KEY ?? "" },
    manifest,
  });
  const out = join(folder, RECORDINGS_FOLDER);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const [name, content] of Object.entries(result.written)) await writeFile(join(out, name), content);
  await writeFile(join(folder, "rock-recordings-summary.md"), summary(result, manifest));
  for (const { file, exchanges } of result.counts) console.log(`${file}: ${exchanges} requests`);
  if (result.problems.length) {
    // Not stderr: Windows PowerShell can turn a native command's stderr into a failure of its own.
    for (const problem of result.problems) console.log(`not as expected: ${problem}`);
    process.exitCode = 1;
  } else console.log(`Recorded ${result.counts.reduce((sum, c) => sum + c.exchanges, 0)} requests; dropped ${result.dropped} rows that aren't the test church's.`);
}
