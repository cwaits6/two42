import type { DirectoryPerson } from "@/data/types";

import { saveContact } from "./saveContact";
import { saveFromDirectory } from "./useDirectory";

jest.mock("./saveContact", () => ({ saveContact: jest.fn(async () => {}) }));
jest.mock("@/services", () => ({ backend: {} }));
jest.mock("@/member/GroupContext", () => ({ useGroup: jest.fn() }));
jest.mock("@/member/MemberContext", () => ({ useMember: jest.fn() }));

const held = { id: "u1", first_name: "Henry", birth_month: null, family_id: "f1", groups: [] } as unknown as DirectoryPerson;
const directory = {
  orgName: "Grace Fellowship",
  rosters: { g1: new Set(["u1"]), g2: new Set(["u2"]) },
  held: { people: [held], households: [{ id: "f1" }] },
} as unknown as Parameters<typeof saveFromDirectory>[0];

beforeEach(() => jest.clearAllMocks());

describe("saveFromDirectory", () => {
  it("saves the person as two42 holds them, not with the live details shown", () => {
    saveFromDirectory(directory, { group: { groupId: "g1", name: "Young Couples" }, timeZone: "America/Chicago" })({
      ...held,
      birth_month: 4,
    });
    expect(saveContact).toHaveBeenCalledWith(held, {
      household: { id: "f1" },
      groupName: "Young Couples",
      churchName: "Grace Fellowship",
      timeZone: "America/Chicago",
      people: [held],
    });
  });

  it("names the group only when the person is in it", () => {
    saveFromDirectory(directory, { group: { groupId: "g2", name: "Men's Group" }, timeZone: "UTC" })(held);
    expect(jest.mocked(saveContact).mock.calls[0][1].groupName).toBeNull();
    saveFromDirectory(directory, { group: null, timeZone: "UTC" })(held);
    expect(jest.mocked(saveContact).mock.calls[1][1].groupName).toBeNull();
  });
});
