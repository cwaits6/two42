// Holds the drift check to its contract on the committed recordings: values
// never fail it, and a change of shape is named by recording and field.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compareRecordings, describe, readRecordings, report } from "./compare-recordings.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const committed = await readRecordings(join(HERE, "recordings"));
const copy = () => structuredClone(committed);
const lines = (fresh, from = committed) => compareRecordings(from, fresh).differences.map(describe);
const exchange = (files, file, name) => files[file].exchanges.find((e) => e.name === name);

/** Every value changed for another of its kind, as a new install of the same Rock would. */
function otherValues(value, name = "") {
  if (Array.isArray(value)) return value.map((inner) => otherValues(inner, name));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, otherValues(inner, key)]));
  if (typeof value === "number") return value + 1000;
  if (typeof value === "boolean") return !value;
  if (typeof value !== "string") return value;
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return "2031-02-03T04:05:06.7";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(value)) return "0f0e0d0c-0b0a-4908-8706-050403020100";
  return name === "base64" ? value : `${value} again`;
}

function freshInstall() {
  const fresh = copy();
  for (const [file, content] of Object.entries(fresh)) {
    if (!content.exchanges) continue;
    content.rockVersion = "18.4.1";
    for (const e of content.exchanges) {
      if ("json" in e) e.json = otherValues(e.json);
      if ("dropped" in e) e.dropped += 40;
      e.path = e.path.replace(/\d+/g, (id) => String(Number(id) + 1000));
      for (const part of ["$filter", "id", "FirstName", "LastName", "Email", "Phone"]) {
        if (part in e.query) e.query[part] = e.query[part].replace(/\d+/g, (id) => String(Number(id) + 1000));
      }
    }
    assert.ok(content.exchanges.length > 0, file);
  }
  return fresh;
}

test("the committed recordings agree with themselves", () => {
  assert.deepEqual(lines(copy()), []);
});

test("new ids, guids, dates, times, names and dropped counts are not a difference", () => {
  const fresh = freshInstall();
  assert.notDeepEqual(fresh["people.json"], committed["people.json"]);
  assert.deepEqual(lines(fresh), []);
});

test("a date-time is one type whatever its fraction or zone", () => {
  const fresh = copy();
  const sent = exchange(fresh, "workflow-entry.json", "send-1").json;
  const name = Object.keys(sent).find((field) => /DateTime$/.test(field) && typeof sent[field] === "string");
  sent[name] = "2027-01-02T03:04:05Z";
  assert.deepEqual(lines(fresh), []);
});

// Takes whichever field the recording has, so this still passes on a commit
// that removes one from the recording itself to prove the workflow fails.
test("a field removed by hand from a recording is named with its recording", () => {
  const edited = copy();
  const rows = exchange(edited, "locations.json", "refresh-first-10").json;
  const field = Object.keys(rows[0])[0];
  for (const row of rows) delete row[field];
  assert.deepEqual(lines(committed, edited), [
    `locations.json refresh-first-10: field added: ${field} (Rock sends it, the recording doesn't have it)`,
  ]);
});

/** Two string fields every row of the location reply has, whichever the recording still holds. */
function stringFields(files) {
  const rows = exchange(files, "locations.json", "refresh-first-10").json;
  const found = Object.keys(rows[0]).filter((field) => rows.every((row) => typeof row[field] === "string" && !/^\d{4}-|^[0-9a-f]{8}-/i.test(row[field])));
  assert.ok(found.length >= 2, "the location reply no longer has two string fields; this test needs another reply");
  return found;
}

test("a field Rock stops sending, starts sending or sends as another type is named", () => {
  const fresh = copy();
  const [gone, retyped] = stringFields(fresh);
  for (const row of exchange(fresh, "locations.json", "refresh-first-10").json) {
    assert.ok(!("NotARockField" in row));
    delete row[gone];
    row.NotARockField = "Maricopa";
    row[retyped] = 85002;
  }
  assert.deepEqual(lines(fresh).sort(), [
    "locations.json refresh-first-10: field added: NotARockField (Rock sends it, the recording doesn't have it)",
    `locations.json refresh-first-10: field changed: ${retyped}: string -> number`,
    `locations.json refresh-first-10: field removed: ${gone} (the recording has it, Rock no longer sends it)`,
  ].sort());
});

test("a nested field is named by its path", () => {
  const fresh = copy();
  for (const family of exchange(fresh, "groups.json", "refresh-first-7").json) {
    for (const location of family.GroupLocations) delete location.IsMailingLocation;
  }
  assert.deepEqual(lines(fresh), [
    "groups.json refresh-first-7: field removed: GroupLocations/IsMailingLocation (the recording has it, Rock no longer sends it)",
  ]);
});

test("a field on only some rows is not the same as one on every row", () => {
  const fresh = copy();
  const rows = exchange(fresh, "groups.json", "refresh-first-7").json;
  assert.ok(rows.length > 1);
  delete rows[0].GroupLocations;
  assert.deepEqual(lines(fresh), [
    "groups.json refresh-first-7: field changed: GroupLocations: on every row -> on only some rows",
  ]);
});

test("null agrees with any type", () => {
  const fresh = copy();
  const sent = exchange(fresh, "workflow-entry.json", "send-1").json;
  assert.equal(sent.Description, null);
  sent.Description = "Sent by two42";
  sent.Name = null;
  assert.deepEqual(lines(fresh), []);
});

test("a status, a content type, a kind of body or a row count that changes is named", () => {
  const fresh = copy();
  const rows = exchange(fresh, "locations.json", "refresh-first-10");
  rows.json.push(structuredClone(rows.json[0]));
  const refused = exchange(fresh, "locations.json", "wrongKey-6");
  refused.status = 403;
  refused.contentType = "text/html; charset=utf-8";
  const photo = exchange(fresh, "photos.json", "photos-1");
  photo.base64 = Buffer.from("not a photo").toString("base64");
  const entry = exchange(fresh, "workflow-entry.json", "send-1");
  delete entry.json;
  entry.text = "<html>";
  assert.deepEqual(lines(fresh).sort(), [
    "locations.json refresh-first-10: field changed: rows: 1 -> 2",
    "locations.json wrongKey-6: field changed: content type: none -> text/html",
    "locations.json wrongKey-6: field changed: status: 401 -> 403",
    "photos.json photos-1: field changed: body: a JPEG image -> an image that isn't a JPEG",
    "workflow-entry.json send-1: field changed: body: JSON -> text",
  ]);
});

test("a list inside a reply that holds more rows is named by its path", () => {
  const fresh = copy();
  const locations = exchange(fresh, "groups.json", "refresh-first-7").json.find((family) => family.GroupLocations?.length > 0).GroupLocations;
  const before = exchange(committed, "groups.json", "refresh-first-7").json.reduce((sum, family) => sum + (family.GroupLocations?.length ?? 0), 0);
  locations.push(structuredClone(locations[0]));
  assert.deepEqual(lines(fresh), [
    `groups.json refresh-first-7: field changed: rows in GroupLocations: ${before} -> ${before + 1}`,
  ]);
});

test("a list inside a reply whose rows move between parents is named, whatever the parents' order", () => {
  const sorted = (families) => families.map((family) => family.GroupLocations.length).sort((x, y) => x - y).join(", ");
  const families = exchange(committed, "groups.json", "refresh-first-7").json;
  assert.ok(families.every((family) => Array.isArray(family.GroupLocations)));
  const giver = families.findIndex((family) => family.GroupLocations.length > 0);
  // A taker one row short of the giver would only swap their counts.
  const taker = families.findIndex((family, i) => i !== giver && family.GroupLocations.length !== families[giver].GroupLocations.length - 1);
  assert.ok(giver >= 0 && taker >= 0, "no two families in this reply can show a moved row; this test needs another reply");

  const reordered = copy();
  exchange(reordered, "groups.json", "refresh-first-7").json.reverse();
  assert.deepEqual(lines(reordered), []);

  const moved = copy();
  const rows = exchange(moved, "groups.json", "refresh-first-7").json;
  rows[taker].GroupLocations.push(rows[giver].GroupLocations.pop());
  assert.deepEqual(lines(moved), [
    `groups.json refresh-first-7: field changed: rows in each GroupLocations: ${sorted(families)} -> ${sorted(rows)}`,
  ]);
});

test("a list walked in more or fewer pages, or a recording that is gone, is named", () => {
  const fresh = copy();
  const types = fresh["workflow-types.json"].exchanges;
  types.push({ ...structuredClone(types[0]), name: "destinations-2", query: { ...types[0].query, $skip: "500" } });
  fresh["people.json"].exchanges = fresh["people.json"].exchanges.filter((e) => e.name !== "refresh-again-5");
  delete fresh["photos.json"];
  assert.deepEqual(lines(fresh).sort(), [
    "people.json refresh-again-5: the request removed (recorded, and this run didn't make it)",
    "photos.json: the recording removed (recorded, and this run didn't make it)",
    "workflow-types.json destinations-2: the request added (this run made it, no recording has it)",
  ]);
});

test("a request two42 now makes differently is named as the request, not as Rock's reply", () => {
  const fresh = copy();
  const asked = exchange(fresh, "locations.json", "refresh-first-10");
  asked.query.$select = "Id,Street1";
  asked.query.$filter = "Id eq 99999";
  delete asked.query.$top;
  assert.deepEqual(lines(fresh).sort(), [
    "locations.json refresh-first-10: the request changed: $select: Id,Street1,Street2,City,State,PostalCode,Country -> Id,Street1",
    "locations.json refresh-first-10: the request changed: $top: 1 -> absent",
    "locations.json refresh-first-10: the request changed: parameters: $filter, $select, $top -> $filter, $select",
  ]);
});

test("requests that share a name in one recording are compared in turn", () => {
  const names = committed["people.json"].exchanges.map((e) => e.name);
  assert.ok(new Set(names).size < names.length, "people.json no longer repeats a name; this test needs another recording");
  const repeated = names.find((name, i) => names.indexOf(name) !== i);
  const fresh = copy();
  const second = fresh["people.json"].exchanges.filter((e) => e.name === repeated)[1];
  second.status = 500;
  assert.deepEqual(lines(fresh), [`people.json ${repeated} (2): field changed: status: 200 -> 500`]);
});

test("another test church is the only difference reported", () => {
  const fresh = copy();
  fresh["rock-fixtures.json"].fingerprint = "0".repeat(64);
  delete fresh["photos.json"];
  const found = lines(fresh);
  assert.equal(found.length, 1);
  assert.match(found[0], /^rock-fixtures\.json: field changed: the test church's fingerprint: /);
});

test("another Rock version is stated and is not a difference", () => {
  const fresh = copy();
  const recorded = committed["rock-fixtures.json"].rockVersion;
  fresh["rock-fixtures.json"].rockVersion = `${recorded}.9`;
  const result = compareRecordings(committed, fresh);
  assert.deepEqual(result.differences, []);
  assert.ok(report(result).includes(`The recordings are of Rock ${recorded}; this run's Rock is ${recorded}.9.`));
});

test("the report lists each difference and the run, and no value from a reply", () => {
  const fresh = freshInstall();
  const [gone] = stringFields(fresh);
  for (const row of exchange(fresh, "locations.json", "refresh-first-10").json) delete row[gone];
  const text = report(compareRecordings(committed, fresh), "https://github.com/example/two42/actions/runs/1");
  assert.match(text, /differ from the committed recordings in 1 place\./);
  assert.ok(text.includes(`- \`locations.json refresh-first-10: field removed: ${gone} `));
  assert.match(text, /Run: https:\/\/github\.com\/example\/two42\/actions\/runs\/1/);
  assert.doesNotMatch(text, /Sampleton|example\.com|Example Avenue/);
});

test("the workflow that builds Rock never runs on a pull request", () => {
  const workflow = readFileSync(join(HERE, "../../../.github/workflows/rock-runner-proof.yml"), "utf8").replaceAll("\r\n", "\n");
  const triggers = workflow.slice(workflow.indexOf("\non:\n"), workflow.indexOf("\npermissions:\n"));
  assert.match(triggers, /^ {2}schedule:$/m);
  assert.match(triggers, /^ {2}workflow_dispatch:$/m);
  assert.doesNotMatch(triggers, /pull_request|push:/);
});
