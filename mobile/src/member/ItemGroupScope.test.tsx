import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import type { GroupMembership, Viewer } from "@/data/types";

import { GroupContext, useGroup } from "./GroupContext";
import { ItemGroupScope } from "./ItemGroupScope";

const mockParams: { inGroupId?: string } = {};
const mockReplace = jest.fn();

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ replace: mockReplace }),
}));

const a: GroupMembership = { groupId: "a", name: "Tuesday Group", isLeader: false, permissions: [], color: "#b5552f" };
const b: GroupMembership = { groupId: "b", name: "Young Couples", isLeader: true, permissions: [], color: "#2f6fb5" };
const mockGroups = [a, b];

jest.mock("./MemberContext", () => ({ useMember: () => ({ groups: mockGroups }) }));

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Maya",
  lastName: null,
  suffix: null,
  preferredName: null,
  timeZone: "America/Chicago",
  churchName: null,
};

function Probe() {
  const { group, viewer: scoped } = useGroup();
  return <Text>{`${group.name} as ${scoped.userId}`}</Text>;
}

async function openIn(inGroupId: string) {
  mockParams.inGroupId = inGroupId;
  await render(
    <GroupContext.Provider value={{ viewer, group: a }}>
      <ItemGroupScope>
        <Probe />
      </ItemGroupScope>
    </GroupContext.Provider>,
  );
}

beforeEach(() => mockReplace.mockReset());

describe("opening an item from All groups", () => {
  it("reads and names the item's own group, not the one the tabs sit on", async () => {
    await openIn("b");
    expect(screen.getByText("Young Couples as u1")).toBeTruthy();
    expect(screen.queryByText("Tuesday Group as u1")).toBeNull();
  });

  it("refuses a group the member is not in and offers a way back", async () => {
    await openIn("z");
    expect(screen.getByText("This group isn’t one of yours")).toBeTruthy();
    expect(screen.queryByText(/ as u1$/)).toBeNull();
    await fireEvent.press(screen.getByText("Go to my groups"));
    expect(mockReplace).toHaveBeenCalledWith("/");
  });
});
