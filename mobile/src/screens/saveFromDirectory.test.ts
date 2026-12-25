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

  it("saves no birthday that shows only from the church's records, shown or not", () => {
    const save = saveFromDirectory(directory, { group: null, timeZone: "UTC" });
    // The entry as drawn with the live birthday, and as drawn after Don't show.
    save({ ...held, birth_month: 4, birth_day: 4 });
    save({ ...held, birth_month: null, birth_day: null });
    for (const [person] of jest.mocked(saveContact).mock.calls) {
      expect(person.birth_month).toBeNull();
      expect(person).toBe(held);
    }
    expect(saveContact).toHaveBeenCalledTimes(2);
  });

  it("saves a member's own entry with the birthday and year two42 holds", () => {
    const own = { ...held, id: "u3", birth_month: 4, birth_day: 4, birth_year: 1980 } as DirectoryPerson;
    const mine = { ...directory, held: { people: [held, own], households: [{ id: "f1" }] } } as typeof directory;
    saveFromDirectory(mine, { group: null, timeZone: "UTC" })({ ...own, birth_year: null });
    expect(jest.mocked(saveContact).mock.calls[0][0]).toMatchObject({ id: "u3", birth_month: 4, birth_day: 4, birth_year: 1980 });
  });

  it("names the group only when the person is in it", () => {
    saveFromDirectory(directory, { group: { groupId: "g2", name: "Men's Group" }, timeZone: "UTC" })(held);
    expect(jest.mocked(saveContact).mock.calls[0][1].groupName).toBeNull();
    saveFromDirectory(directory, { group: null, timeZone: "UTC" })(held);
    expect(jest.mocked(saveContact).mock.calls[1][1].groupName).toBeNull();
  });
});
