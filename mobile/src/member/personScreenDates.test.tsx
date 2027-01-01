import { render } from "@testing-library/react-native";

import PersonScreen from "@/app/(member)/g/[groupId]/directory/person/[personId]";
import type { DirectoryPerson, GroupMembership, Viewer } from "@/data/types";
import type { MemberDates } from "@/shared/memberSince";

import { GroupContext } from "./GroupContext";

const mockParams: { current: Record<string, string> } = { current: {} };
const mockShown: { dates: MemberDates | undefined; rendered: boolean } = { dates: undefined, rendered: false };
const mockAsked: (string | null)[] = [];
const since = (year: number): MemberDates => ({ since: { year, month: 9, day: null }, origin: null, changedBy: null, joined: null });
const mockDates: Record<string, Record<string, MemberDates>> = { g1: { p1: since(2015) }, g2: { p1: since(2020) } };

jest.mock("expo-router", () => {
  const none = () => null;
  const Toolbar = Object.assign(none, { Menu: none, MenuAction: none });
  return {
    Stack: { Screen: none, Toolbar },
    useLocalSearchParams: () => mockParams.current,
    useRouter: () => ({ push: jest.fn() }),
  };
});
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: [] }) }));
jest.mock("@/screens/groupSettings/MemberMenu", () => ({ PersonMemberActions: () => null }));
jest.mock("@/screens/messages/useBlockPerson", () => ({ useBlockPerson: () => () => undefined }));
jest.mock("@/screens/messages/useMessagePerson", () => ({ useMessagePerson: () => () => undefined }));
jest.mock("@/screens/reportTarget", () => ({ PROFILE_WHERE: "", useOpenReport: () => () => {} }));
jest.mock("@/ui/Icon", () => ({ useToolbarIcon: () => () => undefined }));
jest.mock("@/screens/useDirectory", () => ({
  householdOf: () => null,
  saveFromDirectory: () => () => {},
  useDirectory: () => ({
    state: { status: "ready", data: { people: [{ id: "p1", first_name: "Ava" } as DirectoryPerson], orgName: "Sample Organization" } },
    controls: {},
    relativesOf: () => [],
    relativesFailed: null,
    reload: () => {},
    refresh: () => {},
    refreshing: false,
  }),
}));
jest.mock("@/screens/useGroupDates", () => ({
  useGroupDates: (groupId: string | null) => {
    mockAsked.push(groupId);
    return { dates: groupId ? mockDates[groupId] : {}, refresh: () => {} };
  },
}));
jest.mock("@/screens/PersonDetail", () => ({
  PersonDetail: (props: { dates?: MemberDates }) => {
    mockShown.dates = props.dates;
    mockShown.rendered = true;
    return null;
  },
}));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };

async function open(params: Record<string, string>) {
  mockParams.current = { personId: "p1", ...params };
  mockShown.dates = undefined;
  mockShown.rendered = false;
  mockAsked.length = 0;
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <PersonScreen />
    </GroupContext.Provider>,
  );
}

it("shows the person's dates in the group the link names as the scope", async () => {
  await open({ group: "g2", scope: "g2" });
  expect(mockShown.dates).toBe(mockDates.g2.p1);
});

it.each([
  ["All my groups", {}],
  ["Everyone in the church", { churchWide: "1" }],
  ["a group's roster on Groups", { from: "g2" }],
])("reads and shows no dates for a person opened from %s", async (_where, params) => {
  await open(params);
  expect(mockShown.rendered).toBe(true);
  expect(mockShown.dates).toBeUndefined();
  expect(mockAsked.every((groupId) => groupId === null)).toBe(true);
});
