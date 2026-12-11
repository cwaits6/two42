// The fake records server's own rules: what counts as the same request, what
// an unrecorded one gets, and that a provider is a folder of recordings.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CA_FILE, FAKE_KEYS, fakeHost } from "./fake-config.mjs";
import { canonicalFilter } from "./matching.mjs";
import { answer, loadRecordings, start } from "./server.mjs";

const root = mkdtempSync(join(tmpdir(), "records-fake-"));
after(() => rmSync(root, { recursive: true, force: true }));

const FILTER = "(LastName eq 'Abel' or LastName eq 'O''Baker and Sons') and IsDeceased eq false";
function provider(name, exchanges) {
  mkdirSync(join(root, name, "recordings"), { recursive: true });
  writeFileSync(join(root, name, "recordings", "people.json"), JSON.stringify({ provider: name, exchanges }));
}
provider("rock", [
  { name: "list", key: "read", method: "GET", path: "/api/People", query: { $filter: FILTER, $top: "5" }, status: 200, contentType: "application/json", json: [{ Id: 7 }] },
  { name: "send", key: "write", method: "POST", path: "/api/Workflows/WorkflowEntry/9", query: {}, status: 200, contentType: "application/json", json: {} },
  { name: "refused", key: "wrong", method: "GET", path: "/api/People", query: { $top: "1" }, status: 401, contentType: "text/plain", text: "no" },
]);
provider("other", [
  { name: "list", key: "read", method: "GET", path: "/v2/people", query: {}, status: 200, contentType: "application/json", json: { data: [] } },
]);
const providers = loadRecordings(root);
const ask = (overrides = {}) =>
  answer(providers, { host: fakeHost("rock"), method: "GET", path: "/api/People", query: { $filter: FILTER, $top: "5" }, key: FAKE_KEYS.read, ...overrides });

test("a recorded request gets the recorded reply", () => {
  const reply = ask();
  assert.equal(reply.status, 200);
  assert.equal(reply.matched, "people/list");
  assert.deepEqual(JSON.parse(reply.body.toString()), [{ Id: 7 }]);
});

test("the query's keys and the operands of and and or may come in any order", () => {
  const reordered = "IsDeceased eq false and (LastName eq 'O''Baker and Sons' or LastName eq 'Abel')";
  assert.equal(ask({ query: { $top: "5", $filter: reordered } }).matched, "people/list");
  assert.equal(canonicalFilter(reordered), canonicalFilter(FILTER));
});

test("an or outside parentheses takes in the whole and beside it", () => {
  const grouped = "IsDeceased eq false and (Id eq 1 or Id eq 2)";
  const bare = "IsDeceased eq false and Id eq 1 or Id eq 2";
  assert.notEqual(canonicalFilter(bare), canonicalFilter(grouped));
  assert.equal(canonicalFilter(bare), canonicalFilter("Id eq 2 or (Id eq 1 and IsDeceased eq false)"));
});

test("a different value, clause, path or method is a different request, refused by method and path", () => {
  for (const overrides of [
    { query: { $filter: FILTER, $top: "6" } },
    { query: { $filter: FILTER.replace("Abel", "Cain"), $top: "5" } },
    { query: { $filter: `${FILTER} and Id gt 3`, $top: "5" } },
    { query: { $filter: FILTER, $top: "5", $skip: "0" } },
    { path: "/api/Groups" },
    { method: "DELETE" },
  ]) {
    const reply = ask(overrides);
    assert.equal(reply.status, 501);
    assert.equal(reply.matched, null);
    const { method = "GET", path = "/api/People" } = overrides;
    assert.ok(reply.body.toString().startsWith(`No recording for ${method} ${path}`), reply.body.toString());
  }
});

test("a reply recorded for one key is not given to the other, or to no key", () => {
  assert.equal(ask({ key: FAKE_KEYS.write }).status, 501);
  assert.equal(ask({ key: undefined }).status, 501);
  assert.equal(ask({ key: FAKE_KEYS.write, method: "POST", path: "/api/Workflows/WorkflowEntry/9", query: {} }).matched, "people/send");
});

test("a key the fake was never given gets what the provider answered a wrong key", () => {
  const reply = ask({ key: "not-a-key" });
  assert.equal(reply.status, 401);
  assert.equal(reply.matched, "people/refused");
});

test("the host names the provider, and each provider answers only its own recordings", () => {
  assert.equal(ask({ host: fakeHost("other"), path: "/v2/people", query: {} }).matched, "people/list");
  assert.equal(ask({ host: fakeHost("other") }).status, 501);
  assert.equal(ask({ host: fakeHost("nobody") }).provider, null);
  assert.equal(ask({ host: "rock.example.com" }).status, 501);
});

test("over https it answers, logs the request without its key and journals it", async () => {
  const lines = [];
  const journal = join(root, "journal.jsonl");
  const server = await start({ port: 0, root, journal, log: (line) => lines.push(line) });
  try {
    const get = (path, key) =>
      new Promise((resolve, reject) => {
        const req = request(
          { host: "127.0.0.1", port: server.address().port, path, servername: fakeHost("rock"), ca: readFileSync(CA_FILE),
            headers: { host: fakeHost("rock"), "authorization-token": key } },
          (res) => {
            let text = "";
            res.on("data", (chunk) => (text += chunk));
            res.on("end", () => resolve({ status: res.statusCode, text }));
          },
        );
        req.on("error", reject);
        req.end();
      });
    assert.deepEqual(await get(`/api/People?$top=5&$filter=${encodeURIComponent(FILTER)}`, FAKE_KEYS.read), { status: 200, text: '[{"Id":7}]' });
    assert.equal((await get("/api/Campuses?$top=1", FAKE_KEYS.read)).text, "No recording for GET /api/Campuses?$top=1");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^records-fake rock GET \/api\/People\?.* -> people\/list \(200\)$/);
  assert.equal(lines[1], "records-fake UNMATCHED rock GET /api/Campuses?$top=1");
  assert.ok(!lines.join("\n").includes(FAKE_KEYS.read));
  const entries = readFileSync(journal, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(entries.map((entry) => entry.matched), ["people/list", null]);
});
