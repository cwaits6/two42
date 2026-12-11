// The test church, as data: every named fixture the seed creates in a fresh
// Rock, the Rock system rows it looks up, and the shape of the seed's output.
// No I/O, so the tests that read a seeded Rock, and the ones that replay its
// answers, import the same names.
//
// Every name here is invented for this file. None comes from Rock's sample
// data or its public demo, and none is a real person's.
import { createHash } from "node:crypto";

/** Rock's stock Guids. Ids differ between installs, so rows are found by Guid. */
export const ROCK_GUIDS = {
  definedValues: {
    recordTypePerson: "36CF10D6-C695-413D-8E7C-4546EFEF385E",
    recordStatusActive: "618F906C-C33D-4FA3-8AEF-E58CB7B63F1E",
    recordStatusInactive: "1DAD99D5-41A9-4865-8366-F269902B80A4",
    recordStatusPending: "283999EC-7346-42E3-B807-BCE9B2BABB49",
    inactiveReasonDeceased: "05D35BC4-5816-4210-965F-1BF44F35A16A",
    married: "5FE5A540-7D9F-433E-B47E-4229D1472248",
    mobilePhone: "407E7E45-7B2E-4FCD-9605-ECB1339F2453",
    homePhone: "AA8732FB-2CEA-4C76-8D6D-6AAA2C6A4303",
    homeLocation: "8C52E53C-2A66-435A-AE6E-5EE307D9A0DC",
  },
  familyRoles: {
    adult: "2639F9A5-2AAE-4E48-A8C3-4FFE86681E42",
    child: "C8B1814F-6AA7-4055-B2D7-48FE20429CB9",
  },
  textFieldType: "9C204CD0-1233-41C5-818A-C5DA439445AA",
  // The action `POST api/Workflows/WorkflowEntry/{WorkflowTypeId}`.
  workflowEntryAction: "16F650EB-59BB-4BFA-AFF1-DD6E90FAC8A4",
  // The Rock Solid Church Sample Data block type, and the one it replaced.
  sampleDataBlockTypes: ["A42E0031-B2B9-403A-845B-9C968D7716A6", "A3958DEF-802C-489A-BCB9-86543ECE30EC"],
};

export const ROCK_CLASS_NAMES = {
  workflowTypesController: "Rock.Rest.Controllers.WorkflowTypesController",
  workflowEntity: "Rock.Model.Workflow",
  workflowTypeEntity: "Rock.Model.WorkflowType",
  restActionEntity: "Rock.Model.RestAction",
  restControllerEntity: "Rock.Model.RestController",
};

/** The controllers two42 reads a church's records through: the read role may view these and nothing else. */
export const READ_CONTROLLERS = [
  "Rock.Rest.Controllers.PeopleController",
  "Rock.Rest.Controllers.GroupsController",
  "Rock.Rest.Controllers.GroupMembersController",
  "Rock.Rest.Controllers.PhoneNumbersController",
  "Rock.Rest.Controllers.LocationsController",
  "Rock.Rest.Controllers.DefinedValuesController",
];

/**
 * The security roles the run's keys sit in. Rock refuses security role
 * membership over REST, so create-api-key.sql writes each key's membership,
 * and creates the read and write roles, before Rock first starts. Rock's own
 * staff roles may write through REST, so the read key has a role of its own.
 */
export const ROLES = {
  seed: { guid: "628C51A8-4613-43ED-A18D-4A6FB999273E", name: "RSR - Rock Administration" },
  read: { guid: "C3D3D1A1-EFA1-4638-B730-AA331AB3BDA4", name: "two42 read church records" },
  write: { guid: "7E1B5C0A-4D2F-4B8E-9A63-2F0C5D1E8B47", name: "two42 send new people" },
};

export const GENDER = { male: 1, female: 2 };

/**
 * Families in creation order. Each is made by adding its first person, which
 * is how Rock makes a family; the rest are added to it.
 */
export const FAMILIES = [
  "coupleFamily",
  "inactiveFamily",
  "deceasedFamily",
  "sameNameFamilyA",
  "sameNameFamilyB",
  "unlistedPhoneFamily",
  "twoAddressFamily",
  "movedFromFamily",
  "movedToFamily",
  "splitFamilyA",
  "splitFamilyB",
  "pendingRecordFamily",
  "pendingMemberFamily",
];

const person = (key, family, role, firstName, lastName, gender, birth, extra = {}) => ({
  key,
  family,
  role,
  firstName,
  lastName,
  gender,
  birth,
  email: role === "adult" ? `${firstName}.${lastName}.${key}@example.com`.toLowerCase() : null,
  ...extra,
});

// A child's birth and graduation years are counted from the run's year, so the
// fixture stays a child however long this file lives.
const child = (yearsOld, graduatesIn) => ({ birthYearOffset: -yearsOld, graduationYearOffset: graduatesIn });

/** People in creation order. The first person named for a family creates it. */
export const PEOPLE = [
  person("coupleSpouseA", "coupleFamily", "adult", "Osric", "Quillfeather", GENDER.male, { month: 3, day: 14, year: 1981 }),
  person("coupleSpouseB", "coupleFamily", "adult", "Wilhelmina", "Quillfeather", GENDER.female, { month: 11, day: 2, year: 1983 }),
  person("coupleChildA", "coupleFamily", "child", "Tobin", "Quillfeather", GENDER.male, { month: 5, day: 9 }, { ...child(10, 8), photo: [196, 98, 58] }),
  person("coupleChildB", "coupleFamily", "child", "Marigold", "Quillfeather", GENDER.female, { month: 9, day: 27 }, { ...child(7, 11), photo: [232, 168, 56] }),
  person("inactivePerson", "inactiveFamily", "adult", "Leopold", "Brambleworth", GENDER.male, { month: 1, day: 22, year: 1975 }),
  person("deceasedPerson", "deceasedFamily", "adult", "Agatha", "Thistlewick", GENDER.female, { month: 7, day: 4, year: 1938 }),
  person("sameNameA", "sameNameFamilyA", "adult", "Rowan", "Marrowby", GENDER.male, { month: 2, day: 11, year: 1979 }),
  person("sameNameB", "sameNameFamilyB", "adult", "Rowan", "Marrowby", GENDER.male, { month: 10, day: 30, year: 1992 }),
  person("unlistedPhonePerson", "unlistedPhoneFamily", "adult", "Cordelia", "Oakenshade", GENDER.female, { month: 6, day: 18, year: 1988 }),
  person("twoAddressPerson", "twoAddressFamily", "adult", "Barnaby", "Fennimoor", GENDER.male, { month: 12, day: 5, year: 1970 }),
  person("movedFromAnchor", "movedFromFamily", "adult", "Henrietta", "Wrenfield", GENDER.female, { month: 4, day: 1, year: 1962 }),
  person("movedPerson", "movedFromFamily", "adult", "Percival", "Wrenfield", GENDER.male, { month: 8, day: 16, year: 1990 }),
  person("movedToAnchor", "movedToFamily", "adult", "Ignatius", "Larkspire", GENDER.male, { month: 3, day: 3, year: 1989 }),
  person("splitParentA", "splitFamilyA", "adult", "Rosalind", "Dunmarrow", GENDER.female, { month: 5, day: 25, year: 1984 }),
  person("splitHouseholdChild", "splitFamilyA", "child", "Juniper", "Dunmarrow", GENDER.female, { month: 2, day: 28 }, child(9, 9)),
  person("splitParentB", "splitFamilyB", "adult", "Emmerich", "Pellwood", GENDER.male, { month: 9, day: 12, year: 1982 }),
  person("pendingRecordPerson", "pendingRecordFamily", "adult", "Thaddeus", "Hollowmere", GENDER.male, { month: 11, day: 19, year: 1995 }),
  person("pendingMemberAnchor", "pendingMemberFamily", "adult", "Lavinia", "Vesperlyn", GENDER.female, { month: 1, day: 8, year: 1968 }),
  person("pendingMemberPerson", "pendingMemberFamily", "adult", "Clementine", "Vesperlyn", GENDER.female, { month: 7, day: 21, year: 1997 }),
];

export const COUPLE = { spouses: ["coupleSpouseA", "coupleSpouseB"], anniversary: "2009-06-20" };

// The 555-01xx block is reserved for fiction.
export const PHONES = [
  { key: "unlistedMobile", person: "unlistedPhonePerson", type: "mobilePhone", number: "6025550141", unlisted: true },
  { key: "listedHome", person: "unlistedPhonePerson", type: "homePhone", number: "6025550142", unlisted: false },
  { key: "listedMobile", person: "coupleSpouseA", type: "mobilePhone", number: "6025550143", unlisted: false },
];

/** Both are home locations of the one family; only the second is the mailing one. */
export const ADDRESSES = [
  { key: "homeAddress", family: "twoAddressFamily", street1: "12 Example Lane", city: "Sampleton", state: "AZ", postalCode: "85001", mailing: false },
  { key: "mailingAddress", family: "twoAddressFamily", street1: "400 Example Avenue Unit 7", city: "Sampleton", state: "AZ", postalCode: "85002", mailing: true },
];

export const MOVE = { person: "movedPerson", from: "movedFromFamily", to: "movedToFamily" };
export const SPLIT = { child: "splitHouseholdChild", families: ["splitFamilyA", "splitFamilyB"] };
export const PENDING_MEMBER = { person: "pendingMemberPerson", family: "pendingMemberFamily" };

export const WORKFLOW_TYPE = {
  key: "intakeWorkflowType",
  name: "two42 fixture new people",
  workTerm: "New person",
  attributes: ["FirstName", "LastName", "Email", "Phone"],
};

/** The person the write key's check sends; never created as a Rock person. */
export const SENT_PERSON = {
  FirstName: "Ottoline",
  LastName: "Pennywhistle",
  Email: "ottoline.pennywhistle@example.com",
  Phone: "6025550199",
};

/**
 * The fields two42 asks Rock for, by the constant that holds them. The seed's
 * check reads with these so a fixture is proven fetchable by the requests the
 * app makes; fixtures.check.mjs fails when a list drifts from its source.
 */
export const TWO42_FIELDS = {
  PERSON_FIELDS: ["Id", "FirstName", "NickName", "LastName", "Email", "BirthMonth", "BirthDay", "BirthYear", "RecordTypeValueId", "RecordStatusValueId", "IsDeceased"],
  COPY_PERSON_FIELDS: ["Id", "FirstName", "NickName", "LastName", "TitleValueId", "SuffixValueId", "Gender", "BirthMonth", "BirthDay", "BirthYear", "AnniversaryDate", "GraduationYear", "PhotoId", "RecordTypeValueId", "RecordStatusValueId", "IsDeceased"],
  PHONE_FIELDS: ["PersonId", "Number", "CountryCode", "IsUnlisted", "NumberTypeValueId"],
  FAMILY_OF_FIELDS: ["Id", "PrimaryFamilyId"],
  MEMBER_FIELDS: ["GroupId", "PersonId", "GroupMemberStatus"],
  MEMBER_PERSON_FIELDS: ["Id", "AgeClassification", "MaritalStatusValueId", "RecordTypeValueId", "RecordStatusValueId", "IsDeceased"],
  CHILD_FIELDS: ["FirstName", "LastName", "BirthMonth", "BirthDay", "GraduationYear", "PhotoId"],
  GROUP_LOCATION_FIELDS: ["Id", "GroupLocations/LocationId", "GroupLocations/GroupLocationTypeValueId", "GroupLocations/IsMailingLocation"],
  LOCATION_FIELDS: ["Id", "Street1", "Street2", "City", "State", "PostalCode", "Country"],
  LIVE_PERSON_FIELDS: ["Id", "BirthMonth", "BirthDay", "AnniversaryDate", "GraduationYear"],
};

/** Where each list above is defined, relative to the repository root. */
export const TWO42_FIELD_SOURCES = {
  PERSON_FIELDS: "supabase/functions/_shared/rock-client.ts",
  COPY_PERSON_FIELDS: "supabase/functions/_shared/rock-copy.ts",
  PHONE_FIELDS: "supabase/functions/_shared/rock-copy.ts",
  FAMILY_OF_FIELDS: "supabase/functions/_shared/rock-households.ts",
  MEMBER_FIELDS: "supabase/functions/_shared/rock-households.ts",
  MEMBER_PERSON_FIELDS: "supabase/functions/_shared/rock-households.ts",
  CHILD_FIELDS: "supabase/functions/_shared/rock-households.ts",
  GROUP_LOCATION_FIELDS: "supabase/functions/_shared/rock-households.ts",
  LOCATION_FIELDS: "supabase/functions/_shared/rock-households.ts",
  LIVE_PERSON_FIELDS: "lib/integrations/rock/live.ts",
};

/**
 * Last names in Rock's sample data, which is the public demo's population.
 * Kept only to prove no fixture shares one.
 */
export const SAMPLE_DATA_LAST_NAMES = [
  "Coffee", "Decker", "Dexter", "Evans", "Foster", "Gilbert", "Greggs", "Hanks", "Hansen", "Harper", "Jackson",
  "Jones", "Lowe", "Marble", "McClintock", "Michaels", "Miller", "Peak", "Peterson", "Richards", "Simmons", "Smith",
  "Song", "Stone", "Sweeney", "Tennant", "Tucker", "Turner", "Webb",
];

export const personByKey = (key) => {
  const found = PEOPLE.find((p) => p.key === key);
  if (!found) throw new Error(`No fixture person is named ${key}.`);
  return found;
};

export const fullName = (p) => `${p.firstName} ${p.lastName}`;

export const fixtureLastNames = () => [...new Set(PEOPLE.map((p) => p.lastName))];

/** A family is named for the last name of the person that creates it. */
export const familyName = (family) => {
  const first = PEOPLE.find((p) => p.family === family);
  if (!first) throw new Error(`No fixture person creates the family ${family}.`);
  return `${first.lastName} family`;
};

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  }
  return value;
}

/**
 * One hash over what makes each fixture the case it is: its key, kind, name
 * and the facts read back from Rock. Ids are left out, so two fresh installs
 * that hold the same test church agree whatever ids Rock handed out.
 */
export function fingerprint(fixtures) {
  const rows = Object.keys(fixtures)
    .sort()
    .map((key) => ({ key, kind: fixtures[key].kind, name: fixtures[key].name, facts: fixtures[key].facts ?? {} }));
  return createHash("sha256").update(JSON.stringify(canonical(rows))).digest("hex");
}

/**
 * The seed's two documents. `manifest` carries no key and is what a run
 * publishes; `output` adds the run's keys and stays on the machine.
 */
export function buildOutput({ rockVersion, baseUrl, keys, workflowTypeId, fixtures, probes, problems }) {
  const manifest = {
    rockVersion,
    baseUrl,
    workflowTypeId,
    fixtures,
    fingerprint: fingerprint(fixtures),
    probes,
    problems,
  };
  return { manifest, output: { ...manifest, keys: { read: keys.read, write: keys.write } } };
}
