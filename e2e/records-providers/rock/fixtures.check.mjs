import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  ADDRESSES,
  FAMILIES,
  PEOPLE,
  PHONES,
  SAMPLE_DATA_LAST_NAMES,
  SENT_PERSON,
  TWO42_FIELDS,
  TWO42_FIELD_SOURCES,
  buildOutput,
  fingerprint,
  fixtureLastNames,
} from "./fixtures.mjs";

const repoRoot = new URL("../../../", import.meta.url);

test("every fixture has its own key", () => {
  const keys = [...PEOPLE.map((p) => p.key), ...FAMILIES, ...PHONES.map((p) => p.key), ...ADDRESSES.map((a) => a.key)];
  assert.equal(new Set(keys).size, keys.length);
});

test("every family is created by a fixture person, and every person is in a listed family", () => {
  assert.deepEqual([...new Set(PEOPLE.map((p) => p.family))], FAMILIES);
  for (const family of FAMILIES) assert.equal(PEOPLE.find((p) => p.family === family).role, "adult");
});

test("no fixture shares a last name with Rock's sample data", () => {
  const sample = new Set(SAMPLE_DATA_LAST_NAMES.map((name) => name.toLowerCase()));
  for (const name of [...fixtureLastNames(), SENT_PERSON.LastName]) assert.ok(!sample.has(name.toLowerCase()), name);
});

test("emails are on example.com and unique, and phone numbers are in the range kept for fiction", () => {
  const emails = [...PEOPLE.map((p) => p.email).filter(Boolean), SENT_PERSON.Email];
  for (const email of emails) assert.match(email, /^[a-z.]+@example\.com$/i);
  assert.equal(new Set(emails).size, emails.length);
  for (const number of [...PHONES.map((p) => p.number), SENT_PERSON.Phone]) assert.match(number, /^\d{3}55501\d\d$/);
});

test("the two people with one name differ in everything else Rock matches on", () => {
  const [a, b] = ["sameNameA", "sameNameB"].map((key) => PEOPLE.find((p) => p.key === key));
  assert.equal(`${a.firstName} ${a.lastName}`, `${b.firstName} ${b.lastName}`);
  assert.notEqual(a.family, b.family);
  assert.notEqual(a.email, b.email);
  assert.notDeepEqual(a.birth, b.birth);
});

test("the fields read are the ones two42 asks Rock for", async () => {
  for (const [name, fields] of Object.entries(TWO42_FIELDS)) {
    const source = await readFile(new URL(TWO42_FIELD_SOURCES[name], repoRoot), "utf8");
    const [, list] = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(source) ?? [];
    assert.ok(list, `${name} is not in ${TWO42_FIELD_SOURCES[name]}`);
    assert.deepEqual([...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]), fields, name);
  }
});

test("the fingerprint ignores ids and changes with a fact", () => {
  const fixtures = (personId, isUnlisted) => ({
    a: { kind: "person", name: "A Name", personId, facts: { family: "f", birthDay: 3 } },
    b: { kind: "phone", name: "A Name, mobilePhone", phoneNumberId: personId + 1, facts: { isUnlisted } },
  });
  assert.equal(fingerprint(fixtures(1, true)), fingerprint(fixtures(900, true)));
  assert.notEqual(fingerprint(fixtures(1, true)), fingerprint(fixtures(1, false)));
});

test("the fixture file carries no key", () => {
  const { manifest, output } = buildOutput({
    rockVersion: "19.9",
    baseUrl: "http://127.0.0.1:8080/",
    keys: { read: "read-key", write: "write-key" },
    workflowTypeId: 7,
    fixtures: {},
    probes: [],
    problems: [],
  });
  assert.equal(manifest.keys, undefined);
  assert.ok(!JSON.stringify(manifest).includes("-key"));
  assert.deepEqual(output.keys, { read: "read-key", write: "write-key" });
});
