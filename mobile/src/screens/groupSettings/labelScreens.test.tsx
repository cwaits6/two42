import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import type { MemberAdmin } from "@/data/peopleBackend";
import { ReadError } from "@/data/backend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { directoryFilter } from "@/screens/directoryFilter";
import { backend } from "@/services";
import { EMPTY_FILTER } from "@/shared/rosterFilter";

import { LabelChoices } from "./LabelChoices";
import { LabelMembers } from "./LabelMembers";
import { labelRefusal, labelSaving, labelSelection } from "./labelSelection";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
let mockGroups: GroupMembership[] = [];
let mockSearch: (text: string) => void = () => {};
let mockFontScale = 1;

jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual("react");
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, { Button: () => null });
  const SearchBar = ({ onChangeText }: { onChangeText: (event: { nativeEvent: { text: string } }) => void }) => {
    mockSearch = (text) => onChangeText({ nativeEvent: { text } });
    return null;
  };
  return {
    Stack: { Screen: () => null, Toolbar, SearchBar },
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  };
});
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }) }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockFontScale }),
}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups }) }));
jest.mock("@/services", () => ({
  backend: { memberAdmin: jest.fn(), directory: jest.fn(), groupRoster: jest.fn(), labelMembers: jest.fn() },
}));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const leader: GroupMembership = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "#B85C38" };
const MEN = { id: "l1", name: "Men", color: "#336699" };
const TABLE = { id: "l2", name: "Tuesday table", color: null };

const person = (id: string, first: string, gender: string) => ({ id, first_name: first, last_name: "Lee", preferred_name: null, suffix: null, avatar_url: null, gender }) as never;
const PEOPLE = [person("a", "Ann", "female"), person("b", "Ben", "male"), person("c", "Cal", "male")];

/** What the server holds; the reads below answer from it, so a screen shows a save only by reading again. */
let applied: Record<string, string[]> = {};
let labels: MemberAdmin["labels"] = [];
let inGroup: string[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  applied = {};
  labels = [MEN, TABLE];
  inGroup = ["a", "b", "c"];
  mockParams = { group: "g1" };
  mockGroups = [leader];
  mockFontScale = 1;
  directoryFilter.set({ groupId: null, filter: EMPTY_FILTER });
  labelSelection.set({ groupId: null, chosen: new Set() });
  labelSaving.set(false);
  labelRefusal.set(null);
  b.directory.mockResolvedValue({ people: PEOPLE } as never);
  b.memberAdmin.mockImplementation(async () => ({
    memberships: inGroup.map((id) => ({ id: `m-${id}`, profileId: id, role: "member" as const })),
    labels: [...labels],
    applied: { ...applied },
    noAccount: [],
  }));
  b.groupRoster.mockImplementation(async () => ({
    teams: [],
    labels: labels as never,
    index: { teamsByProfile: new Map(), labelsByProfile: new Map(Object.entries(applied).map(([id, held]) => [id, new Set(held)])) },
  }));
  b.labelMembers.mockImplementation(async (_viewer, _group, ids, labelId, on) => {
    for (const id of ids.map((m) => m.slice(2))) {
      const held = (applied[id] ?? []).filter((l) => l !== labelId);
      applied[id] = on ? [...held, labelId] : held;
    }
    return { ok: true };
  });
});

const show = (node: React.ReactNode) => render(<GroupContext.Provider value={{ viewer, group: leader }}>{node}</GroupContext.Provider>);
const both = () =>
  show(
    <>
      <LabelMembers />
      <LabelChoices />
    </>,
  );
const row = (id: string) => screen.getByTestId(`label-person-${id}`);
const choice = (name: string) => screen.getByTestId(`label-choice-${name}`);
const count = () => screen.getByTestId("label-members-count");
const enabled = (name: string) => waitFor(() => expect(choice(name).props.accessibilityState.disabled).toBe(false));

async function choose(...ids: string[]) {
  await screen.findByTestId("label-person-a");
  for (const id of ids) await fireEvent.press(row(id));
}

describe("Label members", () => {
  it("applies a label to everyone chosen in one save, and shows it on each of them", async () => {
    await both();
    await choose("a", "b");
    expect(count()).toHaveTextContent("2 selected");
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    expect(b.labelMembers).toHaveBeenCalledWith(viewer, "g1", ["m-a", "m-b"], "l1", true);
    await waitFor(() => expect(row("a").props.accessibilityLabel).toBe("Ann Lee, Men"));
    expect(row("b").props.accessibilityLabel).toBe("Ben Lee, Men");
    expect(row("c").props.accessibilityLabel).toBe("Cal Lee");
    expect(choice("Men").props.accessibilityState.checked).toBe(true);
  });

  it("applies to all what only some have, and removes what all have", async () => {
    applied = { a: ["l1"] };
    await both();
    await choose("a", "b");
    await waitFor(() => expect(choice("Men").props.accessibilityLabel).toBe("Men, Some"));
    await fireEvent.press(choice("Men"));
    expect(b.labelMembers).toHaveBeenLastCalledWith(viewer, "g1", ["m-a", "m-b"], "l1", true);
    await waitFor(() => expect(choice("Men").props.accessibilityState).toEqual({ checked: true, disabled: false }));
    await fireEvent.press(choice("Men"));
    expect(b.labelMembers).toHaveBeenLastCalledWith(viewer, "g1", ["m-a", "m-b"], "l1", false);
    await waitFor(() => expect(choice("Men").props.accessibilityState).toEqual({ checked: false, disabled: false }));
  });

  it("takes no second tap while a save runs, and closes on Done", async () => {
    let finish: (result: { ok: true }) => void = () => {};
    b.labelMembers.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await both();
    await choose("a");
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    expect(choice("Tuesday table").props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(choice("Tuesday table"));
    expect(b.labelMembers).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true }));
    await enabled("Tuesday table");
    await fireEvent.press(screen.getByTestId("label-choices-done"));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("takes no tap after a save until what it wrote is read back", async () => {
    await both();
    await choose("a");
    await enabled("Men");
    const read = b.memberAdmin.getMockImplementation()!;
    const answers: (() => void)[] = [];
    b.memberAdmin.mockImplementation((...args) => new Promise((resolve) => answers.push(() => resolve(read(...args)))));
    await fireEvent.press(choice("Men"));
    await waitFor(() => expect(answers.length).toBeGreaterThan(0));
    expect(labelSaving.get()).toBe(false);
    expect(choice("Men").props.accessibilityState).toEqual({ checked: false, disabled: true });
    await fireEvent.press(choice("Men"));
    expect(b.labelMembers).toHaveBeenCalledTimes(1);
    await act(async () => answers.forEach((go) => go()));
    await waitFor(() => expect(choice("Men").props.accessibilityState).toEqual({ checked: true, disabled: false }));
  });

  it("offers to load again when a save can't be read back, and takes no tap until it is", async () => {
    applied = { a: ["l1"], b: ["l1"] };
    await both();
    await choose("a", "b");
    await enabled("Men");
    const read = b.memberAdmin.getMockImplementation()!;
    b.memberAdmin.mockRejectedValue(new ReadError("ref"));
    await fireEvent.press(choice("Men"));
    expect(await screen.findByText("Could not load teams and labels.")).toBeTruthy();
    expect(choice("Men").props.accessibilityState.disabled).toBe(true);
    b.memberAdmin.mockImplementation(read);
    await fireEvent.press(screen.getByText("Try again"));
    await waitFor(() => expect(choice("Men").props.accessibilityState).toEqual({ checked: false, disabled: false }));
    expect(screen.queryByText("Could not load teams and labels.")).toBeNull();
    expect(b.labelMembers).toHaveBeenCalledTimes(1);
  });

  it("says why on Label members when the sheet closed before the save failed", async () => {
    let finish: (result: { ok: false; message: string }) => void = () => {};
    b.labelMembers.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const page = (sheet: boolean) => (
      <GroupContext.Provider value={{ viewer, group: leader }}>
        <LabelMembers />
        {sheet ? <LabelChoices /> : null}
      </GroupContext.Provider>
    );
    const shown = await render(page(true));
    await choose("a");
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    await shown.rerender(page(false));
    // Opened again while the save runs, the sheet still takes no tap.
    await shown.rerender(page(true));
    await screen.findByTestId("label-choice-Men");
    expect(choice("Men").props.accessibilityState.disabled).toBe(true);
    await shown.rerender(page(false));
    await act(async () => finish({ ok: false, message: "Could not apply the label." }));
    expect(await screen.findByText("Could not apply the label.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("label-members-labels"));
    expect(screen.queryByText("Could not apply the label.")).toBeNull();
  });

  it("takes no tap in a sheet opened during a save until the save is read back", async () => {
    let finish: () => void = () => {};
    const write = b.labelMembers.getMockImplementation()!;
    b.labelMembers.mockImplementation((...args) => new Promise((resolve) => (finish = () => resolve(write(...args)))));
    const page = (sheet: boolean) => (
      <GroupContext.Provider value={{ viewer, group: leader }}>
        <LabelMembers />
        {sheet ? <LabelChoices /> : null}
      </GroupContext.Provider>
    );
    const shown = await render(page(true));
    await choose("a");
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    await shown.rerender(page(false));
    await shown.rerender(page(true));
    await screen.findByTestId("label-choice-Men");
    const read = b.memberAdmin.getMockImplementation()!;
    const answers: (() => void)[] = [];
    b.memberAdmin.mockImplementation((...args) => new Promise((resolve) => answers.push(() => resolve(read(...args)))));
    await act(async () => finish());
    expect(labelSaving.get()).toBe(false);
    expect(choice("Men").props.accessibilityState).toEqual({ checked: false, disabled: true });
    await act(async () => answers.forEach((go) => go()));
    await waitFor(() => expect(choice("Men").props.accessibilityState).toEqual({ checked: true, disabled: false }));
  });

  it("holds a sheet opened during a save when the labels can't be read back", async () => {
    let finish: (result: { ok: true }) => void = () => {};
    b.labelMembers.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const page = (sheet: boolean) => (
      <GroupContext.Provider value={{ viewer, group: leader }}>
        <LabelMembers />
        {sheet ? <LabelChoices /> : null}
      </GroupContext.Provider>
    );
    const shown = await render(page(true));
    await choose("a");
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    await shown.rerender(page(false));
    await shown.rerender(page(true));
    await screen.findByTestId("label-choice-Men");
    const read = b.memberAdmin.getMockImplementation()!;
    b.memberAdmin.mockRejectedValue(new ReadError("ref"));
    await act(async () => finish({ ok: true }));
    expect(await screen.findByText("Could not load teams and labels.")).toBeTruthy();
    expect(choice("Men").props.accessibilityState.disabled).toBe(true);
    b.memberAdmin.mockImplementation(read);
    await fireEvent.press(screen.getByText("Try again"));
    await enabled("Men");
  });

  it("doesn't show one group's failed save on another group's Label members", async () => {
    let finish: (result: { ok: false; message: string }) => void = () => {};
    b.labelMembers.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    mockGroups = [leader, { ...leader, groupId: "g2", name: "Group B" }];
    const shown = await both();
    await choose("a");
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    await shown.unmount();
    mockParams = { group: "g2" };
    await show(<LabelMembers />);
    await screen.findByTestId("label-person-a");
    await act(async () => finish({ ok: false, message: "Could not apply the label." }));
    expect(screen.queryByText("Could not apply the label.")).toBeNull();
  });

  it("offers to load teams and labels again when they can't be read", async () => {
    applied = { b: ["l1"] };
    directoryFilter.set({ groupId: "g1", filter: { teamIds: new Set(), labelIds: new Set(["l1"]) } });
    const read = b.groupRoster.getMockImplementation()!;
    b.groupRoster.mockRejectedValue(new ReadError("ref"));
    await show(<LabelMembers />);
    expect(await screen.findByText("Could not load teams and labels.")).toBeTruthy();
    b.groupRoster.mockImplementation(read);
    await fireEvent.press(screen.getByText("Try again"));
    await waitFor(() => expect(screen.queryAllByTestId(/^label-person-/)).toHaveLength(1));
    expect(screen.queryByText("Could not load teams and labels.")).toBeNull();
  });

  it("leaves why for the Directory when Label members closed too", async () => {
    let finish: (result: { ok: false; message: string }) => void = () => {};
    b.labelMembers.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const shown = await both();
    await choose("a");
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    await shown.unmount();
    await act(async () => finish({ ok: false, message: "Could not apply the label." }));
    expect(labelRefusal.get()).toEqual({ on: "directory", notice: { ok: false, message: "Could not apply the label." } });
  });

  it("says why a label wasn't applied, then reads again without someone who left the group", async () => {
    b.labelMembers.mockImplementation(async () => {
      inGroup = ["a", "c"];
      return { ok: false, message: "Could not apply the label." };
    });
    await both();
    await choose("a", "b");
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    expect(await screen.findByText("Could not apply the label.")).toBeTruthy();
    await waitFor(() => expect(count()).toHaveTextContent("1 selected"));
    expect(screen.queryByTestId("label-person-b")).toBeNull();
    await enabled("Men");
    await fireEvent.press(choice("Men"));
    expect(b.labelMembers).toHaveBeenLastCalledWith(viewer, "g1", ["m-a"], "l1", true);
  });

  it("keeps people chosen when a search or a gender choice hides them", async () => {
    await show(<LabelMembers />);
    await choose("a", "b");
    await act(async () => mockSearch("Cal"));
    expect(screen.queryByTestId("label-person-a")).toBeNull();
    expect(count()).toHaveTextContent("2 selected");
    await act(async () => mockSearch(""));
    await fireEvent.press(screen.getByText("Female (1)"));
    expect(screen.queryByTestId("label-person-b")).toBeNull();
    expect(count()).toHaveTextContent("2 selected");
  });

  it("opens with the Directory's gender and filter", async () => {
    applied = { b: ["l1"] };
    mockParams = { group: "g1", gender: "male" };
    directoryFilter.set({ groupId: "g1", filter: { teamIds: new Set(), labelIds: new Set(["l1"]) } });
    await show(<LabelMembers />);
    expect(await screen.findByTestId("label-person-b")).toBeTruthy();
    expect(screen.queryByTestId("label-person-a")).toBeNull();
    expect(screen.queryByTestId("label-person-c")).toBeNull();
    await fireEvent.press(screen.getByText("Clear filters"));
    expect(screen.getByTestId("label-person-a")).toBeTruthy();
  });

  it("lists no one while the filter it opened with can't be applied yet", async () => {
    applied = { b: ["l1"] };
    directoryFilter.set({ groupId: "g1", filter: { teamIds: new Set(), labelIds: new Set(["l1"]) } });
    let answer: () => void = () => {};
    const read = b.groupRoster.getMockImplementation()!;
    b.groupRoster.mockImplementation((...args) => new Promise((resolve) => (answer = () => resolve(read(...args)))));
    await show(<LabelMembers />);
    expect(await screen.findByLabelText("Loading teams and labels")).toBeTruthy();
    expect(screen.queryAllByTestId(/^label-person-/)).toHaveLength(0);
    await act(async () => answer());
    expect(await screen.findByTestId("label-person-b")).toBeTruthy();
    expect(screen.queryAllByTestId(/^label-person-/)).toHaveLength(1);
  });

  it("opens the labels only once someone is chosen, and starts each opening with no one", async () => {
    const shown = await show(<LabelMembers />);
    await screen.findByTestId("label-person-a");
    expect(screen.getByTestId("label-members-labels").props.accessibilityState.disabled).toBe(true);
    await choose("a");
    await fireEvent.press(screen.getByTestId("label-members-labels"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/directory/label-choices?group=g1");
    await shown.unmount();
    expect(labelSelection.get().chosen.size).toBe(0);
  });

  it("drops the Labels button and closes the sheet when the group's last label is deleted", async () => {
    await both();
    await choose("a");
    await enabled("Men");
    b.labelMembers.mockImplementation(async () => {
      labels = [];
      return { ok: false, message: "Could not apply the label." };
    });
    await fireEvent.press(choice("Men"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("label-members-labels")).toBeNull();
  });

  it("opens for Manage members, and for no one without it", async () => {
    mockGroups = [{ ...leader, isLeader: false, permissions: ["members"] }];
    const shown = await show(<LabelMembers />);
    expect(await screen.findByTestId("label-person-a")).toBeTruthy();
    await shown.unmount();
    jest.clearAllMocks();
    mockGroups = [{ ...leader, isLeader: false, permissions: ["calendar"] }];
    await both();
    expect(await screen.findAllByText("You can't label members in this group.")).toHaveLength(2);
    expect(b.memberAdmin).not.toHaveBeenCalled();
    expect(screen.queryByTestId("label-members-bar")).toBeNull();
  });

  it("stacks its bar at the largest text sizes and keeps it above the home indicator", async () => {
    mockFontScale = 3.1;
    await show(<LabelMembers />);
    const bar = await screen.findByTestId("label-members-bar");
    expect(StyleSheet.flatten(bar.props.style).paddingBottom).toBe(34);
    const children = bar.children as unknown as { props: { style: unknown } }[];
    expect(StyleSheet.flatten(children[0].props.style as never)).toMatchObject({ flexDirection: "column" });
  });
});
