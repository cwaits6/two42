import { act, fireEvent, render, screen } from "@testing-library/react-native";

import PersonScreen from "@/app/(member)/g/[groupId]/directory/person/[personId]";
import PreviewEntry from "@/app/(member)/profile/preview";
import type { DirectoryPerson, DirectoryRead, GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { familyChanged } from "./familyChanges";

const mockViewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;

jest.mock("expo-router", () => {
  const none = () => null;
  const Toolbar = Object.assign(none, { Menu: none, MenuAction: none });
  return {
    Stack: { Screen: none, Toolbar },
    useLocalSearchParams: () => ({ personId: "ava" }),
    useRouter: () => ({ push: jest.fn() }),
  };
});
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: [] }), useViewer: () => mockViewer }));
jest.mock("@/screens/groupSettings/MemberMenu", () => ({ PersonMemberActions: () => null }));
jest.mock("@/screens/messages/useBlockPerson", () => ({ useBlockPerson: () => () => undefined }));
jest.mock("@/screens/messages/useMessagePerson", () => ({ useMessagePerson: () => () => undefined }));
jest.mock("@/screens/reportTarget", () => ({ PROFILE_WHERE: "", useOpenReport: () => () => {} }));
jest.mock("@/screens/saveContact", () => ({ saveContact: jest.fn() }));
jest.mock("@/screens/useGroupDates", () => ({ useGroupDates: () => ({ dates: {}, refresh: () => {} }) }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null, HouseholdPhoto: () => null }));
jest.mock("@/ui/Icon", () => ({ useToolbarIcon: () => () => undefined }));
jest.mock("@/services", () => ({
  backend: {
    directory: jest.fn(),
    liveDirectory: jest.fn(),
    visibleFamilyLinks: jest.fn(),
    ownDirectoryEntry: jest.fn(),
    myFamily: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const ava = {
  id: "ava",
  first_name: "Ava",
  last_name: "Mockingham",
  preferred_name: null,
  suffix: null,
  relationship: null,
  family_id: null,
  groups: [],
  avatar_url: null,
} as unknown as DirectoryPerson;
const names = (who: "parent" | "child", first: string) => ({
  [`${who}_first_name`]: first,
  [`${who}_last_name`]: "Faker",
  [`${who}_preferred_name`]: null,
  [`${who}_suffix`]: null,
});

/** The entry shows without its family, says so, and Try again brings the family in. */
async function failsThenShows(entry: React.ReactElement) {
  await render(entry);
  expect(await screen.findByText("Couldn’t load the family links.")).toBeTruthy();
  expect(screen.getByText("Ava Mockingham")).toBeTruthy();
  await act(async () => {
    await fireEvent.press(screen.getByText("Try again"));
  });
  expect(await screen.findByText("Ruth Faker")).toBeTruthy();
  expect(screen.queryByText("Couldn’t load the family links.")).toBeNull();
}

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

const ruthIsParent = [
  { parent_id: "ruth", child_id: "ava", child_gender: null, ...names("parent", "Ruth"), ...names("child", "Ava") },
] as never;

function personScreen() {
  b.directory.mockResolvedValue({ people: [ava], households: [], rosters: {}, orgName: "Sample Organization" } as unknown as DirectoryRead);
  b.liveDirectory.mockResolvedValue({ mode: "off" });
  return (
    <GroupContext.Provider value={{ viewer: mockViewer, group }}>
      <PersonScreen />
    </GroupContext.Provider>
  );
}

it("says on a person's entry that their family couldn't be read", async () => {
  b.visibleFamilyLinks.mockRejectedValueOnce(new Error("down")).mockResolvedValue(ruthIsParent);
  await failsThenShows(personScreen());
});

it("drops a removed family link from an entry that is already open", async () => {
  b.visibleFamilyLinks.mockResolvedValueOnce(ruthIsParent).mockResolvedValue([]);
  await render(personScreen());
  expect(await screen.findByText("Ruth Faker")).toBeTruthy();
  await act(async () => familyChanged());
  expect(screen.queryByText("Ruth Faker")).toBeNull();
  expect(screen.getByText("Ava Mockingham")).toBeTruthy();
});

it("says so in How others see you", async () => {
  b.ownDirectoryEntry.mockResolvedValue({ unlisted: false, person: ava, household: null });
  b.myFamily.mockRejectedValueOnce(new Error("down")).mockResolvedValue([
    {
      kind: "link",
      id: "l1",
      person_id: "ruth",
      person_is: "parent",
      first_name: "Ruth",
      last_name: "Faker",
      preferred_name: null,
      suffix: null,
      avatar_url: null,
      gender: null,
      has_login: true,
    },
  ]);
  await failsThenShows(<PreviewEntry />);
});
