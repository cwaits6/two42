// Reads the seeded test church back and writes the seed's output.
//
// Every fixture is fetched with the read key, by the requests two42 makes.
// Then each key's limits are probed: the read key must be refused a write, and
// the write key must start the test workflow and be refused everything else
// asked of it. The administrator key is used for one thing only, reading back
// the workflow the write key started.
//
// Reads ROCK_PROOF_URL, ROCK_PROOF_READ_KEY, ROCK_PROOF_WRITE_KEY,
// ROCK_PROOF_API_KEY and rock-seed-state.json in RUNNER_TEMP. Writes
// rock-seed.json (with the two keys, for the test run on this machine) and
// rock-fixtures.json (no key, safe to publish) there, prints the first, and
// exits 1 when any fixture or probe is not as expected.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ADDRESSES,
  COUPLE,
  MOVE,
  PENDING_MEMBER,
  PEOPLE,
  PHONES,
  SENT_PERSON,
  SPLIT,
  TWO42_FIELDS,
  WORKFLOW_TYPE,
  ROCK_GUIDS,
  buildOutput,
  familyName,
  fullName,
  personByKey,
} from "./fixtures.mjs";
import { anyOf, createRockClient, odataGuid, odataString, requiredEnv } from "./rock-rest.mjs";

export const OUTPUT_FILE = "rock-seed.json";
export const MANIFEST_FILE = "rock-fixtures.json";

const REFUSED = [401, 403];
const union = (...lists) => [...new Set(lists.flat())].join(",");
const dateOnly = (value) => (typeof value === "string" ? value.slice(0, 10) : null);

async function definedValueIds(read) {
  const guids = ROCK_GUIDS.definedValues;
  const rows = await read.list("/api/DefinedValues", {
    $filter: anyOf("Guid", Object.values(guids), odataGuid),
    $select: "Id,Guid",
  });
  return Object.fromEntries(
    Object.entries(guids).map(([name, guid]) => [name, rows.find((r) => String(r.Guid).toUpperCase() === guid)?.Id ?? null]),
  );
}

/** Reads the fixtures through the read key and returns them with their facts. */
async function readFixtures(read, anonymous, state, problems) {
  const fixtures = {};
  const expect = (key, condition, what) => {
    if (!condition) problems.push(`${key}: ${what}`);
  };
  const values = await definedValueIds(read);
  const personIds = Object.values(state.people).map((p) => p.id);
  const keyOfPerson = (id) => Object.keys(state.people).find((k) => state.people[k].id === id);
  const keyOfFamily = (id) => Object.keys(state.families).find((k) => state.families[k] === id) ?? null;

  const select = union(
    TWO42_FIELDS.PERSON_FIELDS,
    TWO42_FIELDS.COPY_PERSON_FIELDS,
    TWO42_FIELDS.FAMILY_OF_FIELDS,
    TWO42_FIELDS.MEMBER_PERSON_FIELDS,
    TWO42_FIELDS.CHILD_FIELDS,
    TWO42_FIELDS.LIVE_PERSON_FIELDS,
  );
  const byId = { $filter: anyOf("Id", personIds), $select: select, $top: String(personIds.length) };
  const plain = new Map((await read.list("/api/People", byId)).map((row) => [row.Id, row]));
  const all = new Map((await read.list("/api/People", { ...byId, includeDeceased: "true" })).map((row) => [row.Id, row]));

  const members = await read.list("/api/GroupMembers", {
    $filter: `(${anyOf("GroupId", Object.values(state.families))}) and IsArchived eq false`,
    $select: TWO42_FIELDS.MEMBER_FIELDS.join(","),
    $orderby: "Id",
    $top: "500",
  });
  const membership = (personKey, familyKey) =>
    members.find((m) => m.PersonId === state.people[personKey].id && m.GroupId === state.families[familyKey]) ?? null;

  for (const fixture of PEOPLE) {
    const { id } = state.people[fixture.key];
    const row = all.get(id);
    const facts = {};
    fixtures[fixture.key] = { kind: "person", name: fullName(fixture), personId: id, facts };
    if (!row) {
      problems.push(`${fixture.key}: the read key could not fetch the person`);
      continue;
    }
    expect(fixture.key, row.FirstName === fixture.firstName && row.LastName === fixture.lastName, "the name differs");
    Object.assign(facts, {
      family: keyOfFamily(row.PrimaryFamilyId),
      ageClassification: row.AgeClassification,
      birthMonth: row.BirthMonth,
      birthDay: row.BirthDay,
      recordStatus: Object.keys(values).find((name) => name.startsWith("recordStatus") && values[name] === row.RecordStatusValueId) ?? "other",
      isDeceased: row.IsDeceased,
      returnedByPlainRead: plain.has(id),
    });
    expect(fixture.key, row.BirthMonth === fixture.birth.month && row.BirthDay === fixture.birth.day, "the birthday differs");
    expect(fixture.key, row.RecordTypeValueId === values.recordTypePerson, "the record type is not Person");
    // Rock leaves a deceased person's age classification at 0, unknown, whatever their family role.
    const ageClassification = row.IsDeceased ? 0 : fixture.role === "adult" ? 1 : 2;
    expect(fixture.key, row.AgeClassification === ageClassification, `age classification is ${row.AgeClassification}`);

    if (fixture.graduationYearOffset !== undefined) {
      facts.birthYearOffset = row.BirthYear - state.runYear;
      facts.graduationYearOffset = row.GraduationYear - state.runYear;
      expect(fixture.key, facts.graduationYearOffset === fixture.graduationYearOffset, "the graduation year differs");
      expect(fixture.key, facts.birthYearOffset === fixture.birthYearOffset, "the birth year differs");
    }
    if (fixture.photo) {
      facts.hasPhoto = Boolean(row.PhotoId);
      expect(fixture.key, facts.hasPhoto, "there is no photo");
      if (row.PhotoId) {
        // Asked for the way two42 does, with no key: Rock's photo security decides.
        const image = await anonymous.request("GET", "/GetImage.ashx", {
          query: { id: row.PhotoId, maxwidth: 400, maxheight: 400, format: "jpg" },
          accept: "image/jpeg",
        });
        facts.photoIsJpeg = image.status === 200 && image.body[0] === 0xff && image.body[1] === 0xd8 && image.body[2] === 0xff;
        expect(fixture.key, facts.photoIsJpeg, `the photo request answered ${image.status} without a JPEG`);
      }
    }
    if (COUPLE.spouses.includes(fixture.key)) {
      facts.married = row.MaritalStatusValueId === values.married;
      facts.anniversary = dateOnly(row.AnniversaryDate);
      expect(fixture.key, facts.married, "the marital status is not Married");
      expect(fixture.key, facts.anniversary === COUPLE.anniversary, "the anniversary differs");
    }
  }

  const factsOf = (key) => fixtures[key].facts;
  expect("coupleSpouseB", factsOf("coupleSpouseA").family === "coupleFamily" && factsOf("coupleSpouseB").family === "coupleFamily", "the couple are not in one family");
  expect("inactivePerson", factsOf("inactivePerson").recordStatus === "recordStatusInactive", "the record status is not Inactive");
  expect("deceasedPerson", factsOf("deceasedPerson").isDeceased === true, "the person is not marked deceased");
  expect("deceasedPerson", factsOf("deceasedPerson").recordStatus === "recordStatusInactive", "the record status is not Inactive");
  expect("pendingRecordPerson", factsOf("pendingRecordPerson").recordStatus === "recordStatusPending", "the record status is not Pending");

  // The request two42 suggests matches with: by last name, leaving out the
  // deceased and the inactive.
  const suggested = async (lastName) =>
    read.list("/api/People", {
      $filter: [
        `(LastName eq ${odataString(lastName)})`,
        "IsDeceased eq false",
        `RecordTypeValueId eq ${values.recordTypePerson}`,
        `RecordStatusValueId ne ${values.recordStatusInactive}`,
      ].join(" and "),
      $select: TWO42_FIELDS.PERSON_FIELDS.join(","),
      $orderby: "Id",
      $top: "500",
    });
  const twins = (await suggested(personByKey("sameNameA").lastName)).map((row) => keyOfPerson(row.Id)).sort();
  factsOf("sameNameA").suggestedByLastName = twins;
  factsOf("sameNameB").suggestedByLastName = twins;
  expect("sameNameB", twins.join() === "sameNameA,sameNameB", `the last-name read returned ${twins.join() || "nobody"}`);
  expect("sameNameB", factsOf("sameNameA").family !== factsOf("sameNameB").family, "the two share a family");
  for (const key of ["inactivePerson", "deceasedPerson", "pendingRecordPerson"]) {
    factsOf(key).suggestedByLastName = (await suggested(personByKey(key).lastName)).some((row) => row.Id === state.people[key].id);
  }
  expect("inactivePerson", factsOf("inactivePerson").suggestedByLastName === false, "the last-name read still returns the person");
  expect("deceasedPerson", factsOf("deceasedPerson").suggestedByLastName === false, "the last-name read still returns the person");
  expect("pendingRecordPerson", factsOf("pendingRecordPerson").suggestedByLastName === true, "the last-name read leaves the person out");

  const phoneOwners = [...new Set(PHONES.map((phone) => state.people[phone.person].id))];
  const phoneRows = await read.list("/api/PhoneNumbers", {
    $filter: anyOf("PersonId", phoneOwners),
    $select: TWO42_FIELDS.PHONE_FIELDS.join(","),
    $top: String(phoneOwners.length * 10),
  });
  for (const phone of PHONES) {
    const row = phoneRows.find((r) => r.PersonId === state.people[phone.person].id && r.Number === phone.number);
    const facts = row ? { type: phone.type, isUnlisted: row.IsUnlisted, typeMatches: row.NumberTypeValueId === values[phone.type] } : {};
    fixtures[phone.key] = { kind: "phone", name: `${fullName(personByKey(phone.person))}, ${phone.type}`, phoneNumberId: state.phones[phone.key], facts };
    expect(phone.key, Boolean(row), "the read key could not fetch the number");
    expect(phone.key, row?.IsUnlisted === phone.unlisted, "the unlisted flag differs");
    expect(phone.key, row?.NumberTypeValueId === values[phone.type], "the phone type differs");
  }

  const addressFamily = state.families[ADDRESSES[0].family];
  const [group] = await read.list("/api/Groups", {
    $filter: `Id eq ${addressFamily}`,
    $expand: "GroupLocations",
    $select: TWO42_FIELDS.GROUP_LOCATION_FIELDS.join(","),
    $top: "1",
  });
  const groupLocations = group?.GroupLocations ?? [];
  const locationRows = groupLocations.length
    ? await read.list("/api/Locations", {
        $filter: anyOf("Id", groupLocations.map((g) => g.LocationId)),
        $select: TWO42_FIELDS.LOCATION_FIELDS.join(","),
        $top: String(groupLocations.length),
      })
    : [];
  for (const address of ADDRESSES) {
    const link = groupLocations.find((g) => g.LocationId === state.locations[address.key]);
    const row = locationRows.find((r) => r.Id === state.locations[address.key]);
    const facts = row
      ? { street1: row.Street1, city: row.City, isHomeType: link?.GroupLocationTypeValueId === values.homeLocation, isMailing: link?.IsMailingLocation }
      : {};
    fixtures[address.key] = { kind: "address", name: `${familyName(address.family)}, ${address.street1}`, locationId: state.locations[address.key], facts };
    expect(address.key, Boolean(row && link), "the read key could not fetch the address");
    expect(address.key, row?.Street1 === address.street1, "the street differs");
    expect(address.key, facts.isHomeType === true, "the location is not a home location");
    expect(address.key, link?.IsMailingLocation === address.mailing, "the mailing flag differs");
  }

  for (const [key, familyId] of Object.entries(state.families)) {
    const active = members.filter((m) => m.GroupId === familyId && m.GroupMemberStatus === 1).map((m) => keyOfPerson(m.PersonId)).sort();
    const pending = members.filter((m) => m.GroupId === familyId && m.GroupMemberStatus === 2).map((m) => keyOfPerson(m.PersonId)).sort();
    fixtures[key] = { kind: "family", name: familyName(key), familyId, facts: { activeMembers: active, pendingMembers: pending } };
  }
  expect("movedPerson", factsOf("movedPerson").family === MOVE.to, `the primary family is ${factsOf("movedPerson").family}`);
  expect("movedPerson", !membership(MOVE.person, MOVE.from), "the person is still in the family they left");
  expect("movedPerson", membership(MOVE.person, MOVE.to)?.GroupMemberStatus === 1, "the person is not an active member of the new family");
  for (const family of SPLIT.families) {
    expect(SPLIT.child, membership(SPLIT.child, family)?.GroupMemberStatus === 1, `the child is not an active member of ${family}`);
  }
  expect(SPLIT.child, SPLIT.families.includes(factsOf(SPLIT.child).family), `the primary family is ${factsOf(SPLIT.child).family}`);
  expect(PENDING_MEMBER.person, membership(PENDING_MEMBER.person, PENDING_MEMBER.family)?.GroupMemberStatus === 2, "the family membership is not pending");

  return fixtures;
}

/** Asks for something and records whether Rock allowed or refused it. */
function prober(probes, problems) {
  return async (who, client, expected, method, path, options) => {
    const { status, body } = await client.request(method, path, options);
    const refused = REFUSED.includes(status);
    const ok = expected === "refused" ? refused : status >= 200 && status < 300;
    probes.push({ key: who, request: `${method} ${path}`, expected, status, ok });
    if (!ok) problems.push(`${who} key: ${method} ${path} answered ${status}, expected ${expected}`);
    return { status, body, ok };
  };
}

// Neither write can create anything even if Rock allows it: no workflow type
// has id 0, and a request with no body carries no person.
async function probeReadKey(probe, read) {
  await probe("read", read, "refused", "POST", "/api/Workflows/WorkflowEntry/0");
  await probe("read", read, "refused", "POST", "/api/People");
}

async function probeWriteKey(probe, write, admin, state, fixtures, problems) {
  const listed = await probe("write", write, "allowed", "GET", "/api/WorkflowTypes", {
    query: { $select: "Id,Name,IsActive", $filter: `Id eq ${state.workflowTypeId}` },
  });
  const type = Array.isArray(listed.body) ? listed.body[0] : null;
  const facts = { listedForWriteKey: type?.Name === WORKFLOW_TYPE.name, isActive: type?.IsActive ?? null };
  fixtures[WORKFLOW_TYPE.key] = { kind: "workflowType", name: WORKFLOW_TYPE.name, workflowTypeId: state.workflowTypeId, facts };
  if (!facts.listedForWriteKey) problems.push(`${WORKFLOW_TYPE.key}: the write key's list does not name the type`);

  const started = await probe("write", write, "allowed", "POST", `/api/Workflows/WorkflowEntry/${state.workflowTypeId}`, {
    query: SENT_PERSON,
  });
  if (started.ok) {
    const workflows = await admin.list("/api/Workflows", { $filter: `WorkflowTypeId eq ${state.workflowTypeId}`, $select: "Id", $top: "10" });
    facts.workflowsStarted = workflows.length;
    if (workflows.length !== 1) problems.push(`${WORKFLOW_TYPE.key}: ${workflows.length} workflows were kept, expected 1`);
    const stored = workflows.length
      ? await admin.list("/api/AttributeValues", {
          $filter: `EntityId eq ${workflows[0].Id} and (${anyOf("AttributeId", Object.values(state.attributeIds))})`,
          $select: "AttributeId,Value",
          $top: "10",
        })
      : [];
    facts.storedValues = WORKFLOW_TYPE.attributes.filter(
      (name) => stored.find((row) => row.AttributeId === state.attributeIds[name])?.Value === SENT_PERSON[name],
    );
    if (facts.storedValues.length !== WORKFLOW_TYPE.attributes.length) {
      problems.push(`${WORKFLOW_TYPE.key}: the workflow kept only ${facts.storedValues.join(", ") || "none"} of the four values`);
    }
  }

  for (const path of ["/api/People", "/api/Groups", "/api/GroupMembers", "/api/PhoneNumbers", "/api/Locations", "/api/DefinedValues"]) {
    await probe("write", write, "refused", "GET", path, { query: { $top: "1", $select: "Id" } });
  }
  await probe("write", write, "refused", "POST", "/api/People");
}

export async function check({ baseUrl, keys, adminKey, state, rockVersion, fetcher }) {
  const client = (key) => createRockClient({ baseUrl, key, fetcher });
  const problems = [];
  const probes = [];
  const fixtures = await readFixtures(client(keys.read), client(""), state, problems);
  const probe = prober(probes, problems);
  await probeReadKey(probe, client(keys.read));
  await probeWriteKey(probe, client(keys.write), client(adminKey), state, fixtures, problems);
  return buildOutput({ rockVersion, baseUrl, keys, workflowTypeId: state.workflowTypeId, fixtures, probes, problems });
}

if (import.meta.main) {
  const folder = requiredEnv("RUNNER_TEMP");
  const keys = { read: requiredEnv("ROCK_PROOF_READ_KEY"), write: requiredEnv("ROCK_PROOF_WRITE_KEY") };
  const { STATE_FILE } = await import("./seed-rock.mjs");
  const { manifest, output } = await check({
    baseUrl: requiredEnv("ROCK_PROOF_URL"),
    keys,
    adminKey: requiredEnv("ROCK_PROOF_API_KEY"),
    state: JSON.parse(await readFile(join(folder, STATE_FILE), "utf8")),
    rockVersion: process.env.ROCK_PROOF_ROCK_VERSION ?? "unknown",
  });
  await writeFile(join(folder, MANIFEST_FILE), JSON.stringify(manifest, null, 2));
  await writeFile(join(folder, OUTPUT_FILE), JSON.stringify(output, null, 2));

  // The keys were masked when the run made them; asking again costs nothing
  // and keeps them out of the log should this ever run where they were not.
  if (process.env.GITHUB_ACTIONS) for (const key of Object.values(keys)) console.log(`::add-mask::${key}`);
  console.log(JSON.stringify(output, null, 2));

  if (manifest.problems.length) {
    // Not stderr: Windows PowerShell can turn a native command's stderr into a
    // failure of its own, ahead of the exit code the step reports.
    for (const problem of manifest.problems) console.log(`not as expected: ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`Every fixture and probe is as expected. Fingerprint ${manifest.fingerprint}.`);
  }
}
