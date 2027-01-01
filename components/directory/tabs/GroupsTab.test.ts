// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MemberDates } from "@/lib/directory/memberSince";
import type { DirectoryProfile } from "@/lib/types";

const ava = { id: "ava", first_name: "Ava", last_name: "Sampleton", family_id: null } as unknown as DirectoryProfile;
const avaDates: MemberDates = { since: { year: 2015, month: 9, day: null }, origin: null, changedBy: null, joined: null };
const groupB = { id: "b", name: "Group B", color: "#B5532F", role: "member", permissions: [] };
const groupC = { id: "c", name: "Group C", color: "#B5532F", role: "member", permissions: [] };

const directory = {
  memberships: [groupB, groupC],
  groupRosters: { b: new Set(["ava"]), c: new Set(["ava"]) },
  profileMap: { ava },
  familyMap: {},
  relativesOf: () => [],
  orgName: "Hillside",
  currentUserId: "me",
  reload: () => {},
  loading: false,
  error: false,
  groupDates: { ava: avaDates } as Record<string, MemberDates>,
  scope: { kind: "group", groupId: "b" } as { kind: "group"; groupId: string } | { kind: "mine" },
};
vi.mock("@/components/directory/DirectoryContext", () => ({ useDirectory: () => directory }));
vi.mock("@/components/groups/GroupProvider", () => ({ useDiscoveryOn: () => false }));
vi.mock("@/components/groups/useDiscoverableGroups", () => ({
  useDiscoverableGroups: () => ({ rows: [], loading: false, error: true, reload: () => {} }),
}));
vi.mock("@/components/groups/CreateGroupAction", () => ({ CreateGroupAction: () => null }));
vi.mock("@/components/groups/FindAGroupList", () => ({ DiscoveryRow: () => null, NO_GROUPS_TEXT: "" }));
vi.mock("@/components/directory/GroupCard", () => ({
  GroupCard: ({ onOpenPerson }: { onOpenPerson: (profile: DirectoryProfile) => void }) =>
    createElement("button", { type: "button", onClick: () => onOpenPerson(ava) }, "Open Ava"),
}));
const shown = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock("@/components/directory/PersonCard", () => ({
  PersonCard: (props: Record<string, unknown>) => {
    shown.props = props;
    return null;
  },
}));

const { GroupsTab } = await import("./GroupsTab");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(async () => {
  window.scrollTo = () => {};
  shown.props = null;
  directory.scope = { kind: "group", groupId: "b" };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(GroupsTab)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function openAvaFrom(groupName: string) {
  const row = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes(groupName))!;
  await act(async () => row.click());
  const person = [...host.querySelectorAll("button")].find((el) => el.textContent === "Open Ava")!;
  await act(async () => person.click());
}

it("gives a person opened from the scope's own group their dates in it", async () => {
  await openAvaFrom("Group B");
  expect(shown.props).toMatchObject({ groupId: "b", dates: avaDates });
});

it("gives no dates to a person opened from another group's roster", async () => {
  await openAvaFrom("Group C");
  expect(shown.props?.groupId).toBe("c");
  expect(shown.props?.dates).toBeUndefined();
});

it("gives no dates when the directory is not on one group", async () => {
  directory.scope = { kind: "mine" };
  await act(async () => root.render(createElement(GroupsTab)));
  await openAvaFrom("Group B");
  expect(shown.props?.groupId).toBe("b");
  expect(shown.props?.dates).toBeUndefined();
});
