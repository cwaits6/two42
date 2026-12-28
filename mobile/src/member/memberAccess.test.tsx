import { act, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import type { GroupMembership, Viewer } from "@/data/types";
import { backend } from "@/services";
import { pageMemory } from "@/shared/pageMemory";

import { markGroupsChanged } from "./groupsChanged";
import { MemberProvider } from "./MemberContext";

jest.mock("@/services", () => {
  const { createStore } = jest.requireActual("@/shared/store");
  return {
    session: createStore({ status: "signedIn", userId: "u1", recovering: false }),
    backend: { viewer: jest.fn(), memberships: jest.fn() },
  };
});

const mocked = jest.mocked(backend);
const group = (permissions: string[]): GroupMembership => ({ groupId: "g1", name: "Group A", isLeader: false, permissions, color: "" });

it("empties the page memory when the member's permissions come back changed, and only then", async () => {
  mocked.viewer.mockResolvedValue({ userId: "u1", orgId: "o1", role: "member" } as Viewer);
  mocked.memberships.mockResolvedValue([group(["teams"])]);
  await render(
    <MemberProvider>
      <Text>Pages</Text>
    </MemberProvider>,
  );
  expect(await screen.findByText("Pages")).toBeTruthy();
  pageMemory.set("servingTeamsAdmin", "teams", pageMemory.generation());
  await act(async () => markGroupsChanged());
  expect(pageMemory.size()).toBe(1);
  mocked.memberships.mockResolvedValue([group([])]);
  await act(async () => markGroupsChanged());
  expect(pageMemory.size()).toBe(0);
});
