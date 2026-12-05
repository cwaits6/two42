// Creates the test church in a freshly installed Rock, through Rock's REST API
// with the run's administrator key: every fixture in fixtures.mjs, the test
// workflow type, and the write role's three permissions. It is not meant to be
// run twice against one Rock, and refuses a Rock that already holds a fixture.
//
// Reads ROCK_PROOF_URL and ROCK_PROOF_API_KEY, and writes the ids it was given
// (no key) to rock-seed-state.json in RUNNER_TEMP for check-rock.mjs.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import {
  ADDRESSES,
  COUPLE,
  FAMILIES,
  MOVE,
  PENDING_MEMBER,
  PEOPLE,
  PHONES,
  ROCK_CLASS_NAMES,
  ROCK_GUIDS,
  READ_CONTROLLERS,
  ROLES,
  SPLIT,
  WORKFLOW_TYPE,
  fixtureLastNames,
} from "./fixtures.mjs";
import { anyOf, createRockClient, odataGuid, odataString, requiredEnv } from "./rock-rest.mjs";

export const STATE_FILE = "rock-seed-state.json";

// A flat colour square, so a photo fixture is a real image of nobody.
function flatPng([red, green, blue], size = 64) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3).map((_, i) => [red, green, blue][i % 3])]);
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function idsByGuid(rock, path, guids) {
  const rows = await rock.list(path, { $filter: anyOf("Guid", Object.values(guids), odataGuid), $select: "Id,Guid" });
  const found = {};
  for (const [name, guid] of Object.entries(guids)) {
    const row = rows.find((r) => String(r.Guid).toUpperCase() === guid);
    if (!row) throw new Error(`Rock has no ${path} row for ${name}.`);
    found[name] = row.Id;
  }
  return found;
}

async function lookups(rock) {
  const entityType = async (name) =>
    (await rock.one("api/EntityTypes", { $filter: `Name eq ${odataString(name)}`, $select: "Id" }, `entity type ${name}`)).Id;
  const role = async (which) => {
    const row = await rock.one(
      "api/Groups",
      { $filter: `Guid eq ${odataGuid(ROLES[which].guid)}`, $select: "Id,Name,IsSecurityRole" },
      `${which} role`,
    );
    if (row.Name !== ROLES[which].name || row.IsSecurityRole !== true) {
      throw new Error(`The ${which} role is not the security role the key step creates.`);
    }
    return row.Id;
  };
  const controller = async (className) =>
    (await rock.one("api/RestControllers", { $filter: `ClassName eq ${odataString(className)}`, $select: "Id" }, `controller ${className}`)).Id;
  const readControllers = [];
  for (const className of READ_CONTROLLERS) readControllers.push(await controller(className));
  return {
    definedValues: await idsByGuid(rock, "api/DefinedValues", ROCK_GUIDS.definedValues),
    familyRoles: await idsByGuid(rock, "api/GroupTypeRoles", ROCK_GUIDS.familyRoles),
    textFieldType: (await idsByGuid(rock, "api/FieldTypes", { text: ROCK_GUIDS.textFieldType })).text,
    workflowEntryAction: (await idsByGuid(rock, "api/RestActions", { entry: ROCK_GUIDS.workflowEntryAction })).entry,
    workflowTypesController: await controller(ROCK_CLASS_NAMES.workflowTypesController),
    readControllers,
    entityTypes: {
      workflow: await entityType(ROCK_CLASS_NAMES.workflowEntity),
      workflowType: await entityType(ROCK_CLASS_NAMES.workflowTypeEntity),
      restAction: await entityType(ROCK_CLASS_NAMES.restActionEntity),
      restController: await entityType(ROCK_CLASS_NAMES.restControllerEntity),
    },
    readRoleId: await role("read"),
    writeRoleId: await role("write"),
  };
}

async function refuseSeededRock(rock) {
  const taken = await rock.list("api/People", {
    includeDeceased: "true",
    $filter: anyOf("LastName", fixtureLastNames(), odataString),
    $select: "Id",
    $top: "1",
  });
  if (taken.length) throw new Error("This Rock already holds a fixture's last name. The seed runs once, on a fresh Rock.");
}

function personBody(fixture, ids, runYear) {
  const values = ids.definedValues;
  const inCouple = COUPLE.spouses.includes(fixture.key);
  const status = {
    inactivePerson: values.recordStatusInactive,
    deceasedPerson: values.recordStatusInactive,
    pendingRecordPerson: values.recordStatusPending,
  };
  const body = {
    IsSystem: false,
    FirstName: fixture.firstName,
    NickName: fixture.firstName,
    LastName: fixture.lastName,
    Gender: fixture.gender,
    RecordTypeValueId: values.recordTypePerson,
    RecordStatusValueId: status[fixture.key] ?? values.recordStatusActive,
    BirthMonth: fixture.birth.month,
    BirthDay: fixture.birth.day,
    BirthYear: fixture.birth.year ?? runYear + fixture.birthYearOffset,
  };
  if (fixture.email) body.Email = fixture.email;
  if (fixture.graduationYearOffset !== undefined) body.GraduationYear = runYear + fixture.graduationYearOffset;
  if (inCouple) {
    body.MaritalStatusValueId = values.married;
    body.AnniversaryDate = `${COUPLE.anniversary}T00:00:00`;
  }
  if (fixture.key === "deceasedPerson") {
    body.IsDeceased = true;
    body.RecordStatusReasonValueId = values.inactiveReasonDeceased;
  }
  return body;
}

// Rock answers 200 with an existing person's id when it judges the posted one
// a duplicate; only 201 means this fixture was created.
async function createPeople(rock, ids, runYear) {
  const people = {};
  const families = {};
  for (const fixture of PEOPLE) {
    const body = personBody(fixture, ids, runYear);
    const id =
      families[fixture.family] === undefined
        ? await rock.expect([201], "POST", "api/People", { json: body })
        : await rock.expect([201], "POST", `api/People/AddNewPersonToFamily/${families[fixture.family]}`, {
            query: { groupRoleId: ids.familyRoles[fixture.role] },
            json: body,
          });
    const row = await rock.one(
      "api/People",
      { includeDeceased: "true", $filter: `Id eq ${id}`, $select: "Id,Guid,PrimaryFamilyId" },
      `person ${fixture.key}`,
    );
    if (!row.PrimaryFamilyId) throw new Error(`Rock gave ${fixture.key} no family.`);
    families[fixture.family] ??= row.PrimaryFamilyId;
    if (row.PrimaryFamilyId !== families[fixture.family]) throw new Error(`${fixture.key} is not in ${fixture.family}.`);
    people[fixture.key] = { id: row.Id, guid: row.Guid };
    console.log(`created ${fixture.key} as person ${row.Id} in family ${row.PrimaryFamilyId}`);
  }
  for (const family of FAMILIES) {
    if (families[family] === undefined) throw new Error(`No fixture person created ${family}.`);
  }
  return { people, families };
}

async function addPhotos(rock, people) {
  for (const fixture of PEOPLE.filter((p) => p.photo)) {
    const stored = await rock.expect([200], "POST", "api/People/UpdatePersonProfilePhoto", {
      query: { personGuid: people[fixture.key].guid, filename: `${fixture.key}.png` },
      bytes: flatPng(fixture.photo),
    });
    if (!stored) throw new Error(`Rock did not keep the photo for ${fixture.key}.`);
    console.log(`added a photo to ${fixture.key}`);
  }
}

async function addPhones(rock, ids, people) {
  const phones = {};
  for (const phone of PHONES) {
    phones[phone.key] = await rock.expect([201], "POST", "api/PhoneNumbers", {
      json: {
        IsSystem: false,
        PersonId: people[phone.person].id,
        Number: phone.number,
        CountryCode: "1",
        NumberTypeValueId: ids.definedValues[phone.type],
        IsMessagingEnabled: false,
        IsUnlisted: phone.unlisted,
      },
    });
    console.log(`created ${phone.key} as phone number ${phones[phone.key]}`);
  }
  return phones;
}

async function addAddresses(rock, ids, families) {
  const locations = {};
  for (const [order, address] of ADDRESSES.entries()) {
    const locationId = await rock.expect([201], "POST", "api/Locations", {
      json: {
        IsActive: true,
        Street1: address.street1,
        City: address.city,
        State: address.state,
        PostalCode: address.postalCode,
        Country: "US",
      },
    });
    await rock.expect([201], "POST", "api/GroupLocations", {
      json: {
        GroupId: families[address.family],
        LocationId: locationId,
        GroupLocationTypeValueId: ids.definedValues.homeLocation,
        IsMailingLocation: address.mailing,
        IsMappedLocation: false,
        Order: order,
      },
    });
    locations[address.key] = locationId;
    console.log(`created ${address.key} as location ${locationId}`);
  }
  return locations;
}

async function moveAndSplit(rock, ids, people, families) {
  const add = (personKey, familyKey, role, removeFromOtherFamilies) =>
    rock.expect([201], "POST", "api/People/AddExistingPersonToFamily", {
      query: {
        personId: people[personKey].id,
        familyId: families[familyKey],
        groupRoleId: ids.familyRoles[role],
        removeFromOtherFamilies,
      },
    });
  await add(MOVE.person, MOVE.to, "adult", true);
  console.log(`moved ${MOVE.person} from ${MOVE.from} to ${MOVE.to}`);
  await add(SPLIT.child, SPLIT.families[1], "child", false);
  console.log(`added ${SPLIT.child} to ${SPLIT.families[1]} as well`);
}

async function makeMemberPending(rock, people, families) {
  const member = await rock.one(
    "api/GroupMembers",
    {
      $filter: `PersonId eq ${people[PENDING_MEMBER.person].id} and GroupId eq ${families[PENDING_MEMBER.family]}`,
      $select: "Id",
    },
    "pending family member",
  );
  await rock.expect([204], "PATCH", `api/GroupMembers/${member.Id}`, { json: { GroupMemberStatus: 2 } });
  console.log(`made ${PENDING_MEMBER.person} a pending member of ${PENDING_MEMBER.family}`);
}

async function createWorkflowType(rock, ids) {
  const workflowTypeId = await rock.expect([201], "POST", "api/WorkflowTypes", {
    json: {
      IsSystem: false,
      IsActive: true,
      Name: WORKFLOW_TYPE.name,
      Order: 0,
      WorkTerm: WORKFLOW_TYPE.workTerm,
      IsPersisted: true,
      LoggingLevel: 0,
    },
  });
  const attributeIds = {};
  for (const [order, key] of WORKFLOW_TYPE.attributes.entries()) {
    attributeIds[key] = await rock.expect([201], "POST", "api/Attributes", {
      json: {
        IsSystem: false,
        FieldTypeId: ids.textFieldType,
        EntityTypeId: ids.entityTypes.workflow,
        EntityTypeQualifierColumn: "WorkflowTypeId",
        EntityTypeQualifierValue: String(workflowTypeId),
        Key: key,
        Name: key,
        Order: order,
        IsGridColumn: false,
        IsMultiValue: false,
        IsRequired: false,
        AllowSearch: false,
      },
    });
  }
  console.log(`created the workflow type as ${workflowTypeId}`);
  return { workflowTypeId, attributeIds };
}

// The whole of what the write key may do: start a workflow, list workflow
// types, and view the test type. Rock reads these after its cache is rebuilt.
// The whole of what the read key may do: view the controllers two42 reads.
async function grantReadRole(rock, ids) {
  for (const controllerId of ids.readControllers) {
    await rock.expect([201], "POST", "api/Auths", {
      json: {
        EntityTypeId: ids.entityTypes.restController,
        EntityId: controllerId,
        Action: "View",
        Order: 0,
        AllowOrDeny: "A",
        SpecialRole: 0,
        GroupId: ids.readRoleId,
      },
    });
  }
  console.log(`granted the read role its ${ids.readControllers.length} permissions`);
}

async function grantWriteRole(rock, ids, workflowTypeId) {
  const grants = [
    { EntityTypeId: ids.entityTypes.restAction, EntityId: ids.workflowEntryAction, Action: "Edit" },
    { EntityTypeId: ids.entityTypes.restController, EntityId: ids.workflowTypesController, Action: "View" },
    { EntityTypeId: ids.entityTypes.workflowType, EntityId: workflowTypeId, Action: "View" },
  ];
  for (const grant of grants) {
    await rock.expect([201], "POST", "api/Auths", {
      json: { ...grant, Order: 0, AllowOrDeny: "A", SpecialRole: 0, GroupId: ids.writeRoleId },
    });
  }
  console.log(`granted the write role its ${grants.length} permissions`);
}

export async function seed({ baseUrl, key, runYear = new Date().getUTCFullYear(), fetcher }) {
  const rock = createRockClient({ baseUrl, key, fetcher });
  const ids = await lookups(rock);
  await refuseSeededRock(rock);
  const { people, families } = await createPeople(rock, ids, runYear);
  await addPhotos(rock, people);
  const phones = await addPhones(rock, ids, people);
  const locations = await addAddresses(rock, ids, families);
  await moveAndSplit(rock, ids, people, families);
  await makeMemberPending(rock, people, families);
  const { workflowTypeId, attributeIds } = await createWorkflowType(rock, ids);
  await grantReadRole(rock, ids);
  await grantWriteRole(rock, ids, workflowTypeId);
  return { runYear, people, families, phones, locations, workflowTypeId, attributeIds, writeRoleId: ids.writeRoleId };
}

if (import.meta.main) {
  const state = await seed({ baseUrl: requiredEnv("ROCK_PROOF_URL"), key: requiredEnv("ROCK_PROOF_API_KEY") });
  await writeFile(join(requiredEnv("RUNNER_TEMP"), STATE_FILE), JSON.stringify(state, null, 2));
  console.log(`Seeded ${Object.keys(state.people).length} people in ${Object.keys(state.families).length} families.`);
}
