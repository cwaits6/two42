import { ReadError } from "./backend";
import { readOwnDirectoryEntry } from "./ownEntry";
import { PROFILE_COLUMNS } from "./profileColumns";
import { dropped, ok, recordingClient, refused } from "./testing/recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const profile = {
  id: "u1",
  first_name: "Henry",
  last_name: "Mockingham",
  family_id: "h1",
  relationship: "primary",
  hide_email: false,
  is_unlisted: false,
  phone_mobile: "+12175550142",
};
const teams = ok([
  { teams: { id: "t2", name: "Hospitality", color: null, icon: null, display_order: 2 } },
  { teams: null },
  { teams: { id: "t1", name: "Serving Team", color: null, icon: null, display_order: 1 } },
]);
const email = { rpc: { get_own_email: ok("henry.mockingham@example.test") } };
const answers = (overrides = {}) => ({
  profiles: ok(profile),
  team_members: teams,
  families_directory_full: ok({ id: "h1", family_name: "Mockingham", members: null, family_members_list: [{ id: "p1" }] }),
  ...overrides,
});

describe("readOwnDirectoryEntry", () => {
  it("shapes the member's own profile the way the directory lists it", async () => {
    const { client, queries, rpcs } = recordingClient(answers(), email);
    const entry = await readOwnDirectoryEntry(client, viewer, "id, family_name");
    expect(entry).toMatchObject({
      unlisted: false,
      person: {
        id: "u1",
        email: "henry.mockingham@example.test",
        phone_mobile: "+12175550142",
        groups: [
          { id: "t1", name: "Serving Team" },
          { id: "t2", name: "Hospitality" },
        ],
      },
      household: { id: "h1", members: [], family_members_list: [{ id: "p1" }] },
    });
    expect(rpcs).toEqual([["get_own_email", undefined]]);
    expect(queries.profiles[0][0][1]).toBe(PROFILE_COLUMNS);
    for (const table of ["profiles", "team_members", "families_directory_full"]) {
      expect(queries[table][0]).toContainEqual(["eq", "org_id", "o1"]);
    }
    expect(queries.families_directory_full[0]).toContainEqual(["eq", "id", "h1"]);
  });

  it("leaves out an email the member hides", async () => {
    const { client } = recordingClient(answers({ profiles: ok({ ...profile, hide_email: true }) }), email);
    expect(await readOwnDirectoryEntry(client, viewer, "id")).toMatchObject({ person: { email: null } });
  });

  it("says a member hidden from the directory is hidden, and reads no household", async () => {
    const { client, queries } = recordingClient(answers({ profiles: ok({ ...profile, is_unlisted: true }) }), email);
    await expect(readOwnDirectoryEntry(client, viewer, "id")).resolves.toEqual({ unlisted: true });
    expect(queries.families_directory_full).toBeUndefined();
  });

  it("still shows the entry without teams or a household that can't be read", async () => {
    const { client } = recordingClient(answers({ team_members: refused, families_directory_full: refused }), email);
    expect(await readOwnDirectoryEntry(client, viewer, "id")).toMatchObject({ person: { groups: [] }, household: null });
    const offline = recordingClient(answers({ team_members: dropped, families_directory_full: dropped }), email);
    expect(await readOwnDirectoryEntry(offline.client, viewer, "id")).toMatchObject({ person: { unreadParts: ["groups"] }, unreadParts: ["household"] });
  });

  it("fails when the profile or the email can't be read", async () => {
    await expect(readOwnDirectoryEntry(recordingClient(answers({ profiles: refused }), email).client, viewer, "id")).rejects.toBeInstanceOf(ReadError);
    await expect(readOwnDirectoryEntry(recordingClient(answers({ profiles: ok(null) }), email).client, viewer, "id")).rejects.toBeInstanceOf(ReadError);
    await expect(
      readOwnDirectoryEntry(recordingClient(answers(), { rpc: { get_own_email: refused } }).client, viewer, "id"),
    ).rejects.toBeInstanceOf(ReadError);
  });
});
