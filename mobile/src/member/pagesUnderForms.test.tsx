import { render, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import PersonScreen from "@/app/(member)/g/[groupId]/directory/person/[personId]";
import MemberScreen from "@/app/(member)/profile/admin/members/[id]";
import type { GroupMembership, Viewer } from "@/data/types";
import { Screen } from "@/ui/Screen";

import { GroupContext } from "./GroupContext";

jest.mock("expo-router", () => {
  const none = () => null;
  const Toolbar = Object.assign(none, { Menu: none, MenuAction: none });
  return {
    Stack: { Screen: none, Toolbar },
    useLocalSearchParams: () => ({ id: "p1", personId: "p1" }),
    useRouter: () => ({ push: jest.fn() }),
  };
});
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: [] }) }));
jest.mock("@/screens/groupSettings/MemberMenu", () => ({ PersonMemberActions: () => null }));
jest.mock("@/screens/messages/useBlockPerson", () => ({ useBlockPerson: () => () => undefined }));
jest.mock("@/screens/messages/useMessagePerson", () => ({ useMessagePerson: () => () => undefined }));
jest.mock("@/screens/reportTarget", () => ({ PROFILE_WHERE: "", useOpenReport: () => () => {} }));
jest.mock("@/ui/Icon", () => ({ useToolbarIcon: () => () => undefined }));
jest.mock("@/screens/PersonDetail", () => ({ PersonDetail: () => null }));
jest.mock("@/screens/useDirectory", () => ({
  useDirectory: () => ({ state: { status: "loading" }, controls: {}, reload: () => {}, refresh: () => {}, refreshing: false }),
}));
jest.mock("@/screens/useGroupDates", () => ({ useGroupDates: () => ({ dates: {}, refresh: () => {} }) }));
jest.mock("@/screens/churchAdmin/AdminOnly", () => ({ AdminOnly: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/screens/churchAdmin/MemberDetail", () => ({ MemberDetail: () => null }));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "#B85C38" };

const movesForKeyboard = () => screen.root!.props.automaticallyAdjustKeyboardInsets;

it("moves a page for the keyboard unless it says it has no fields", async () => {
  await render(
    <Screen>
      <Text>Form</Text>
    </Screen>,
  );
  expect(movesForKeyboard()).toBe(true);
});

it("keeps a person's Directory entry still while a form over it has the keyboard open", async () => {
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <PersonScreen />
    </GroupContext.Provider>,
  );
  expect(movesForKeyboard()).toBe(false);
});

it("keeps a member's page under Church admin still while a form over it has the keyboard open", async () => {
  await render(<MemberScreen />);
  expect(movesForKeyboard()).toBe(false);
});
