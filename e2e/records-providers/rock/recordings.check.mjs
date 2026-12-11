// Holds the committed recordings to the scenario: making the scenario's calls
// again, with two42's Rock code and the recordings as Rock, must find an
// answer to every request and write the same files. A change to what two42
// asks Rock for fails here, before any browser starts, until it is recorded
// again.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FAKE_KEYS, fakeHost } from "../fake-config.mjs";
import { describeRequest } from "../matching.mjs";
import { answer, loadRecordings } from "../server.mjs";
import { record } from "./record-rock.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FOLDER = join(HERE, "recordings");
const FIXTURE_FILE = "rock-fixtures.json";
const files = readdirSync(FOLDER).filter((name) => name.endsWith(".json") && name !== FIXTURE_FILE).sort();
const read = (name) => JSON.parse(readFileSync(join(FOLDER, name), "utf8"));
const manifest = read(FIXTURE_FILE);
// The recorder only talks to this machine; the recordings stand in for the Rock there.
const BASE_URL = "http://127.0.0.1:8080/";
const KEYS = { read: "check-read-key", write: "check-write-key", admin: "check-admin-key" };

function replay() {
  const providers = loadRecordings(join(HERE, ".."));
  const unanswered = [];
  const fetcher = async (url, init = {}) => {
    const sent = new Headers(init.headers).get("authorization-token");
    const role = Object.keys(KEYS).find((name) => KEYS[name] === sent);
    const request = {
      method: (init.method ?? "GET").toUpperCase(),
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
    };
    const reply = answer(providers, { host: fakeHost("rock"), ...request, key: sent === null ? undefined : (FAKE_KEYS[role] ?? sent) });
    if (!reply.matched) unanswered.push(describeRequest(request));
    return new Response(reply.body, { status: reply.status, headers: { "content-type": reply.contentType } });
  };
  return { fetcher, unanswered };
}

test("the recordings answer every call in the scenario, and recording them again changes nothing", async () => {
  const { fetcher, unanswered } = replay();
  // The recorder stops at the first refused call, so name the unrecorded requests before its error.
  const result = await record({ baseUrl: BASE_URL, keys: KEYS, manifest, fetcher }).catch((error) => {
    if (unanswered.length === 0) throw error;
    throw new Error(
      `two42 made ${unanswered.length} request${unanswered.length === 1 ? "" : "s"} no recording answers:\n` +
        unanswered.map((line) => `  ${line}`).join("\n"),
      { cause: error },
    );
  });
  assert.deepEqual(unanswered, []);
  assert.deepEqual(result.problems, []);
  const again = Object.keys(result.written).filter((name) => name !== FIXTURE_FILE).sort();
  assert.deepEqual(again, files);
  const exchanges = (content) => content.exchanges.map((exchange) => ({ ...exchange, dropped: 0 }));
  for (const name of files) assert.deepEqual(exchanges(JSON.parse(result.written[name])), exchanges(read(name)), name);
});

test("every recording is of the one Rock the fixture file describes", () => {
  assert.ok(files.length > 0);
  assert.match(manifest.fingerprint, /^[0-9a-f]{64}$/);
  for (const name of files) {
    const { provider, rockVersion, fingerprint } = read(name);
    assert.deepEqual({ provider, rockVersion, fingerprint }, { provider: "rock", rockVersion: manifest.rockVersion, fingerprint: manifest.fingerprint }, name);
  }
});

test("no recording keeps a key, a header or an address", () => {
  assert.deepEqual(Object.keys(manifest).filter((name) => /key|url|address/i.test(name)), []);
  for (const name of [...files, FIXTURE_FILE]) {
    const text = readFileSync(join(FOLDER, name), "utf8");
    assert.doesNotMatch(text, /authorization|cookie|rock_proof|127\.0\.0\.1|localhost/i, name);
    for (const key of Object.values(FAKE_KEYS)) assert.ok(!text.includes(key), name);
  }
  for (const name of files) {
    for (const exchange of read(name).exchanges) {
      const allowed = ["name", "key", "method", "path", "query", "status", "contentType", "json", "text", "base64", "dropped"];
      assert.deepEqual(Object.keys(exchange).filter((field) => !allowed.includes(field)), [], `${name} ${exchange.name}`);
      assert.ok(["read", "write", "none", "wrong"].includes(exchange.key), `${name} ${exchange.name}`);
    }
  }
});

test("every person a recording names is one of the fixtures", () => {
  const people = new Set(Object.values(manifest.fixtures).map((fixture) => fixture.personId).filter(Boolean));
  for (const exchange of read("people.json").exchanges) {
    if (!Array.isArray(exchange.json)) continue;
    for (const row of exchange.json) {
      // A row that is only a time, which the refresh reads as its mark, names nobody.
      if (Object.keys(row).every((name) => name === "ModifiedDateTime")) continue;
      assert.ok(people.has(row.Id), `people.json ${exchange.name} names person ${row.Id}`);
    }
  }
});
