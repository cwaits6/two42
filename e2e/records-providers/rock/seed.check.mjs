// Runs the seed and its check against the stand-in for Rock in
// rock-stand-in.mjs, so their own logic is exercised without Windows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { check } from "./check-rock.mjs";
import { PEOPLE, WORKFLOW_TYPE } from "./fixtures.mjs";
import { fakeRock, STAND_IN_KEYS as KEYS, STAND_IN_URL as BASE_URL } from "./rock-stand-in.mjs";
import { seed } from "./seed-rock.mjs";

async function seedAndCheck(options = {}, { recycle = true } = {}) {
  const rock = fakeRock(options);
  const state = await seed({ baseUrl: BASE_URL, key: KEYS.admin, runYear: 2030, fetcher: rock.fetcher });
  if (recycle) rock.recycle();
  const result = await check({
    baseUrl: BASE_URL,
    keys: { read: KEYS.read, write: KEYS.write },
    adminKey: KEYS.admin,
    state,
    rockVersion: "19.9",
    fetcher: rock.fetcher,
  });
  return { rock, state, ...result };
}

// The seed narrates each step it takes; that belongs in a run's log, not here.
test.beforeEach((t) => t.mock.method(console, "log", () => {}));

test("the seed creates every fixture and the check reads each one back", async () => {
  const { manifest } = await seedAndCheck();
  assert.deepEqual(manifest.problems, []);
  for (const person of PEOPLE) assert.equal(manifest.fixtures[person.key].kind, "person");
  assert.equal(manifest.fixtures[WORKFLOW_TYPE.key].facts.workflowsStarted, 1);
  assert.deepEqual(manifest.fixtures[WORKFLOW_TYPE.key].facts.storedValues, WORKFLOW_TYPE.attributes);
  assert.deepEqual(manifest.fixtures.splitFamilyB.facts.activeMembers, ["splitHouseholdChild", "splitParentB"]);
  assert.deepEqual(manifest.fixtures.movedFromFamily.facts.activeMembers, ["movedFromAnchor"]);
  assert.deepEqual(manifest.fixtures.pendingMemberFamily.facts.pendingMembers, ["pendingMemberPerson"]);
  assert.equal(manifest.fixtures.deceasedPerson.facts.returnedByPlainRead, false);
  assert.ok(manifest.probes.every((probe) => probe.ok));
});

test("two installs that hand out different ids produce the same fixtures", async () => {
  const first = await seedAndCheck({ firstId: 1 });
  const second = await seedAndCheck({ firstId: 5000 });
  assert.notEqual(first.manifest.fixtures.coupleSpouseA.personId, second.manifest.fixtures.coupleSpouseA.personId);
  assert.deepEqual(Object.keys(first.manifest.fixtures), Object.keys(second.manifest.fixtures));
  assert.equal(first.manifest.fingerprint, second.manifest.fingerprint);
});

test("the keys are in the output and never in the fixture file", async () => {
  const { manifest, output } = await seedAndCheck();
  assert.deepEqual(output.keys, { read: KEYS.read, write: KEYS.write });
  const published = JSON.stringify(manifest);
  for (const key of Object.values(KEYS)) assert.ok(!published.includes(key));
  assert.ok(!JSON.stringify(output).includes(KEYS.admin));
});

test("a read key that Rock lets write is reported, with the status Rock gave", async () => {
  const { manifest } = await seedAndCheck({ readCanWrite: true });
  const refusals = manifest.probes.filter((probe) => probe.key === "read");
  assert.deepEqual(refusals.map((probe) => probe.ok), [false, false]);
  assert.equal(manifest.problems.length, 2);
  assert.match(manifest.problems[0], /^read key: POST \/api\/Workflows\/WorkflowEntry\/0 answered 200, expected refused$/);
});

test("permissions Rock has not yet read leave the read key refused, and the check stops", async () => {
  await assert.rejects(seedAndCheck({}, { recycle: false }), /GET \/api\/DefinedValues answered 401/);
});

test("the seed refuses a Rock that already holds the fixtures", async () => {
  const { rock } = await seedAndCheck();
  await assert.rejects(seed({ baseUrl: BASE_URL, key: KEYS.admin, runYear: 2030, fetcher: rock.fetcher }), /already holds a fixture/);
});
