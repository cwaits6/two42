import { fireEvent, render, screen } from "@testing-library/react-native";

import Directory from "@/app/(member)/g/[groupId]/directory/index";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { saveContact } from "@/screens/saveContact";
import { backend } from "@/services";

const mockGroup: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };

jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    Stack: { Screen: () => null, SearchBar: () => null },
    useIsFocused: () => true,
    useRouter: () => ({ push: jest.fn() }),
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
  };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  default: () => ({ width: 1194, height: 834, scale: 2, fontScale: 1 }),
}));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: [mockGroup] }) }));
jest.mock("@/screens/TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/screens/groupSettings/MemberMenu", () => ({ PersonMemberActions: () => null, managedGroup: () => null }));
jest.mock("@/screens/saveContact", () => ({ saveContact: jest.fn() }));
jest.mock("@/screens/saveEveryone", () => ({ useSaveEveryone: () => () => {} }));
jest.mock("@/screens/messages/useMessagePerson", () => ({ useMessagePerson: () => () => undefined }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null, HouseholdPhoto: () => null }));
jest.mock("@/services", () => ({
  backend: { directory: jest.fn(), liveDirectory: jest.fn(), visibleFamilyLinks: jest.fn(), groupRoster: jest.fn(), groupDates: jest.fn() },
}));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const person = (id: string, first: string) => ({
  id,
  first_name: first,
  last_name: "Faker",
  preferred_name: null,
  suffix: null,
  relationship: null,
  family_id: null,
  groups: [],
  avatar_url: null,
});

it("saves a contact opened from Family with the group's name, beside the list", async () => {
  b.directory.mockResolvedValue({
    people: [person("ava", "Ava"), person("ruth", "Ruth")],
    households: [],
    rosters: { g1: new Set(["ava", "ruth"]) },
    orgVisible: false,
    discoveryOn: false,
    orgName: "Sample Organization",
    viewerFamilyId: null,
  } as never);
  b.liveDirectory.mockResolvedValue({ mode: "off" });
  b.visibleFamilyLinks.mockResolvedValue([
    {
      parent_id: "ruth",
      parent_first_name: "Ruth",
      parent_last_name: "Faker",
      parent_preferred_name: null,
      parent_suffix: null,
      child_id: "ava",
      child_first_name: "Ava",
      child_last_name: "Faker",
      child_preferred_name: null,
      child_suffix: null,
      child_gender: null,
    },
  ] as never);
  b.groupRoster.mockResolvedValue({ teams: [], labels: [], index: { teamsByProfile: new Map(), labelsByProfile: new Map() } });
  b.groupDates.mockResolvedValue([] as never);

  await render(
    <GroupContext.Provider value={{ viewer, group: mockGroup }}>
      <Directory />
    </GroupContext.Provider>,
  );
  await fireEvent.press(await screen.findByLabelText("Ava Faker"));
  await fireEvent.press(await screen.findByTestId("family-ruth"));
  await fireEvent.press(screen.getByTestId("save-contact"));
  expect(saveContact).toHaveBeenCalledWith(expect.objectContaining({ id: "ruth" }), expect.objectContaining({ groupName: "Group A" }));
});
