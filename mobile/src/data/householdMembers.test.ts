import { ReadError } from "./backend";
import {
  clearClaimedBirthday,
  hasOpenInvite,
  readHouseholdMemberProfile,
  readHouseholdPersonForEdit,
  saveHouseholdMemberProfile,
  saveHouseholdPerson,
  setMemberRelationship,
} from "./householdMembers";
import { PROFILE_COLUMNS } from "./profileColumns";
import { ok, recordingClient, refused, respond } from "./testing/recordingClient";
import type { NewHouseholdPerson, Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const HOUSEHOLD = "f1";
const MEMBER = "u2";
const PERSON = "p1";

describe("a household member's profile", () => {
  it("is read only inside the member's church and household", async () => {
    const { client, queries } = recordingClient({ profiles: ok({ id: MEMBER, first_name: "Olivia" }) });
    await expect(readHouseholdMemberProfile(client, viewer, HOUSEHOLD, MEMBER)).resolves.toMatchObject({ id: MEMBER });
    const [select, ...filters] = queries.profiles[0];
    expect(select[1]).toBe(PROFILE_COLUMNS);
    expect(filters).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", "o1"],
        ["eq", "family_id", HOUSEHOLD],
        ["eq", "id", MEMBER],
      ]),
    );
  });

  it("is nothing for someone outside the household, and fails when it can't be read", async () => {
    await expect(readHouseholdMemberProfile(recordingClient({ profiles: ok(null) }).client, viewer, HOUSEHOLD, MEMBER)).resolves.toBeNull();
    await expect(
      readHouseholdMemberProfile(recordingClient({ profiles: refused }).client, viewer, HOUSEHOLD, MEMBER),
    ).rejects.toBeInstanceOf(ReadError);
  });

  it("saves to that member's row in the member's church", async () => {
    const { client, queries } = recordingClient({ profiles: ok([{ id: MEMBER }]) });
    await expect(saveHouseholdMemberProfile(client, viewer, MEMBER, { employer: "Springfield Library" })).resolves.toEqual({ ok: true });
    expect(queries.profiles[0]).toEqual([
      ["update", { employer: "Springfield Library" }],
      ["eq", "org_id", "o1"],
      ["eq", "id", MEMBER],
      ["select", "id"],
    ]);
  });

  it.each([ok([]), refused])("fails when the save wrote no row", async (answer) => {
    const { client } = recordingClient({ profiles: answer });
    await expect(saveHouseholdMemberProfile(client, viewer, MEMBER, { employer: "x" })).resolves.toEqual({
      ok: false,
      message: "Couldn't save the profile. Try again.",
    });
    await expect(setMemberRelationship(client, viewer, MEMBER, "child")).resolves.toEqual({
      ok: false,
      message: "Couldn't change the relationship. Try again.",
    });
  });

  it("changes only the relationship", async () => {
    const { client, queries } = recordingClient({ profiles: ok([{ id: MEMBER }]) });
    await expect(setMemberRelationship(client, viewer, MEMBER, "spouse")).resolves.toEqual({ ok: true });
    expect(queries.profiles[0][0]).toEqual(["update", { relationship: "spouse" }]);
  });
});

describe("clearClaimedBirthday", () => {
  it("blanks the date on the record the profile claimed and reads it back", async () => {
    const { client, queries } = recordingClient({ family_members: [ok(null), ok([])] });
    await expect(clearClaimedBirthday(client, viewer, MEMBER)).resolves.toEqual({ ok: true, kept: false });
    expect(queries.family_members[0]).toEqual([
      ["update", { birth_month: null, birth_day: null, birth_year: null }],
      ["eq", "org_id", "o1"],
      ["eq", "claimed_profile_id", MEMBER],
    ]);
    expect(queries.family_members[1]).toEqual(
      expect.arrayContaining([
        ["eq", "claimed_profile_id", MEMBER],
        ["not", "birth_month", "is", null],
      ]),
    );
  });

  it("says the household still lists the date when the write was filtered out", async () => {
    const { client } = recordingClient({ family_members: [ok(null), ok([{ id: PERSON }])] });
    await expect(clearClaimedBirthday(client, viewer, MEMBER)).resolves.toEqual({ ok: true, kept: true });
  });

  it("fails when either step fails", async () => {
    const first = recordingClient({ family_members: [refused, ok([])] });
    await expect(clearClaimedBirthday(first.client, viewer, MEMBER)).resolves.toEqual({ ok: false });
    expect(first.queries.family_members).toHaveLength(1);
    const second = recordingClient({ family_members: [ok(null), refused] });
    await expect(clearClaimedBirthday(second.client, viewer, MEMBER)).resolves.toEqual({ ok: false });
  });
});

describe("someone listed without an account", () => {
  it("is read for editing only while unclaimed, in this household", async () => {
    const { client, queries } = recordingClient({ family_members: ok({ id: PERSON, first_name: "Ben" }) });
    await expect(readHouseholdPersonForEdit(client, viewer, HOUSEHOLD, PERSON)).resolves.toMatchObject({ id: PERSON });
    // Without it the form takes an invited adult for a child, and saving drops their birth year.
    expect(queries.family_members[0][0]).toEqual(["select", expect.stringContaining("listed_as_adult")]);
    expect(queries.family_members[0]).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", "o1"],
        ["eq", "family_id", HOUSEHOLD],
        ["eq", "id", PERSON],
        ["is", "claimed_profile_id", null],
      ]),
    );
    await expect(
      readHouseholdPersonForEdit(recordingClient({ family_members: refused }).client, viewer, HOUSEHOLD, PERSON),
    ).rejects.toBeInstanceOf(ReadError);
  });

  it("knows whether an invite is still open", async () => {
    const open = recordingClient({ family_invites: ok([{ id: "i1" }]) });
    await expect(hasOpenInvite(open.client, viewer, PERSON)).resolves.toBe(true);
    expect(open.queries.family_invites[0]).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", "o1"],
        ["eq", "family_member_id", PERSON],
        ["is", "accepted_at", null],
      ]),
    );
    await expect(hasOpenInvite(recordingClient({ family_invites: ok([]) }).client, viewer, PERSON)).resolves.toBe(false);
    await expect(hasOpenInvite(recordingClient({ family_invites: refused }).client, viewer, PERSON)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("saveHouseholdPerson", () => {
  const person = { first_name: "Ben", last_name: "Mockingham", relationship: "child" } as NewHouseholdPerson;
  const save = (token: string | null = "token") => saveHouseholdPerson(recordingClient({}, { token }).client, PERSON, person);

  it("sends the person to the web app and succeeds on the person it saved", async () => {
    const fetchMock = respond(200, { data: { id: PERSON } });
    await expect(save()).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/household\/members\/p1$/);
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(init?.body as string)).toEqual(person);

    respond(200, { data: { id: "someone else" } });
    await expect(save()).resolves.toEqual({ ok: false, message: "Couldn't save Ben. Try again." });
  });

  it("shows the web app's message for a field it refused", async () => {
    respond(400, { fieldErrors: { first_name: "Enter a first name." } });
    await expect(save()).resolves.toEqual({ ok: false, message: "Enter a first name." });
    respond(400, { error: "Invalid input" });
    await expect(save()).resolves.toEqual({ ok: false, message: "Couldn't save Ben. Try again." });
  });

  it("says when they may not, and when the person is gone", async () => {
    respond(403, { error: "Forbidden" });
    await expect(save()).resolves.toEqual({ ok: false, message: "Couldn't save Ben. You don't have permission to do that." });
    respond(404, { error: "Not found" });
    await expect(save()).resolves.toEqual({ ok: false, message: "They're no longer in your household." });
  });

  it("says the household changed when the person has since claimed an account", async () => {
    respond(409, { error: "Your household changed. Go back and open it again." });
    await expect(save()).resolves.toEqual({ ok: false, message: "Your household changed. Go back and open it again." });
  });

  it("asks the member to sign in again without a session", async () => {
    await expect(save(null)).resolves.toEqual({ ok: false, message: "Couldn't save Ben. Sign in again, then try again." });
  });
});
