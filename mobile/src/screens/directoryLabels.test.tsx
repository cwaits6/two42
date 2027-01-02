import { act, fireEvent, render, screen } from "@testing-library/react-native";

import Directory from "@/app/(member)/g/[groupId]/directory/index";
import HouseholdScreen from "@/app/(member)/g/[groupId]/directory/household/[householdId]";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { EMPTY_FILTER } from "@/shared/rosterFilter";

import { directoryFilter } from "./directoryFilter";
import { labelRefusal } from "./groupSettings/labelSelection";
import { rosterChanged } from "./groupSettings/peopleChanges";

const mockPush = jest.fn();
let mockGroups: GroupMembership[] = [];

jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    Stack: { Screen: () => null, SearchBar: () => null },
    useIsFocused: () => true,
    useLocalSearchParams: () => ({ householdId: "h1" }),
    useRouter: () => ({ push: mockPush }),
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
  };
});
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups }) }));
jest.mock("./TabHeader", () => ({ TabHeader: () => null }));
jest.mock("./saveContact", () => ({ saveContact: jest.fn() }));
jest.mock("./saveEveryone", () => ({ useSaveEveryone: () => () => {} }));
jest.mock("./messages/useMessagePerson", () => ({ useMessagePerson: () => () => null }));
jest.mock("@/services", () => ({
  backend: { directory: jest.fn(), liveDirectory: jest.fn(), groupRoster: jest.fn(), groupDates: jest.fn() },
}));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const leads = (groupId: string): GroupMembership => ({ groupId, name: `Group ${groupId}`, isLeader: true, permissions: [], color: "#B85C38" });
const LABELS = [
  { id: "l1", name: "Men", color: "#336699" },
  { id: "l2", name: "Tuesday table", color: null },
];
const person = (id: string, first: string, gender: string) => ({ id, first_name: first, last_name: "Lee", preferred_name: null, suffix: null, avatar_url: null, gender }) as never;

const roster = (labels = LABELS) =>
  b.groupRoster.mockResolvedValue({
    teams: [{ id: "t1", name: "Greeters", color: null, icon: null }],
    labels,
    index: { teamsByProfile: new Map(), labelsByProfile: new Map(labels.length > 0 ? [["b", new Set(["l1", "l2"])]] : []) },
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockGroups = [leads("g1")];
  directoryFilter.set({ groupId: null, filter: EMPTY_FILTER });
  labelRefusal.set(null);
  b.directory.mockResolvedValue({
    people: [person("a", "Ann", "female"), person("b", "Ben", "male")],
    households: [],
    rosters: Object.fromEntries(["g1", "g2"].map((id) => [id, new Set(["a", "b"])])),
    orgVisible: false,
    discoveryOn: false,
    orgName: "Hillside",
    viewerFamilyId: null,
  } as never);
  b.liveDirectory.mockResolvedValue({ mode: "off" } as never);
  b.groupDates.mockResolvedValue([] as never);
  roster();
});

const show = async () => {
  await render(
    <GroupContext.Provider value={{ viewer, group: mockGroups[0] }}>
      <Directory />
    </GroupContext.Provider>,
  );
  await screen.findByTestId("directory-filter");
};
const button = () => screen.queryByTestId("directory-label-members");

describe("Labels on the Directory", () => {
  it("shows a person's labels under their name, and reads them out with it", async () => {
    await show();
    expect(screen.getByLabelText("Ben Lee, Men, Tuesday table")).toBeTruthy();
    expect(screen.getByText("Men")).toBeTruthy();
    expect(screen.getByText("Tuesday table")).toBeTruthy();
    expect(screen.getByLabelText("Ann Lee")).toBeTruthy();
  });

  it("opens Label members for the group shown, with the gender chosen", async () => {
    await show();
    await fireEvent.press(screen.getByText("Male (1)"));
    await fireEvent.press(button()!);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/g1/directory/label-members", params: { group: "g1", gender: "male" } });
  });

  it("has no Label members in a group without labels", async () => {
    roster([]);
    await show();
    expect(button()).toBeNull();
  });

  it("has no Label members for someone without Manage members, who still sees the labels", async () => {
    mockGroups = [{ ...leads("g1"), isLeader: false, permissions: ["calendar"] }];
    await show();
    expect(button()).toBeNull();
    expect(screen.getByLabelText("Ben Lee, Men, Tuesday table")).toBeTruthy();
  });

  it("has neither while several groups are shown", async () => {
    mockGroups = [leads("g1"), leads("g2")];
    await show();
    expect(button()).toBeTruthy();
    await fireEvent.press(screen.getByTestId("directory-scope"));
    await fireEvent.press(screen.getByText("All my groups"));
    expect(button()).toBeNull();
    expect(screen.getByLabelText("Ben Lee")).toBeTruthy();
  });

  it("says why a label wasn't saved when Label members closed first", async () => {
    await show();
    await act(async () => labelRefusal.set({ on: "directory", notice: { ok: false, message: "Could not apply the label." } }));
    expect(screen.getByText("Could not apply the label.")).toBeTruthy();
    await act(async () => labelRefusal.set({ on: "label-members", groupId: "g1", notice: { ok: false, message: "Could not remove the label." } }));
    expect(screen.queryByText("Could not remove the label.")).toBeNull();
  });
});

describe("The directory under the profile menu", () => {
  it.each([
    ["Directory", Directory],
    ["A household", HouseholdScreen],
  ])("%s reads again when a member or a household's photo changes there", async (_name, Page) => {
    await render(
      <GroupContext.Provider value={{ viewer, group: mockGroups[0] }}>
        <Page />
      </GroupContext.Provider>,
    );
    expect(b.directory).toHaveBeenCalledTimes(1);
    await act(async () => rosterChanged());
    expect(b.directory).toHaveBeenCalledTimes(2);
  });
});
