import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import type { ServingWriteResult, TeamRosterRead } from "@/data/servingBackend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { rosterChanges } from "@/screens/groupSettings/peopleChanges";
import { backend } from "@/services";

import { AssignSheet } from "./AssignSheet";
import { assignRequest, sheetOutcome } from "./sheet";

const mockBack = jest.fn();
let mockFontScale = 1;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 375, height: 812, scale: 3, fontScale: mockFontScale }),
}));
let mockPrevented: { on: boolean; onBack?: () => void } = { on: false };
let mockTitle = "";
let mockSearch: { placeholder?: string; onChangeText?: (event: { nativeEvent: { text: string } }) => void } | null = null;
jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  const { useEffect } = jest.requireActual("react");
  const Button = ({ children, onPress, disabled }: { children: string; onPress: () => void; disabled?: boolean }) => (
    // Pressable while disabled, so a tap that lands before the header shows it is tested too.
    <Text accessibilityRole="button" accessibilityLabel={children} accessibilityState={{ disabled: !!disabled }} onPress={onPress}>
      {children}
    </Text>
  );
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, { Button });
  const Screen = ({ options }: { options: { title: string } }) => {
    useEffect(() => {
      mockTitle = options.title;
    });
    return null;
  };
  const SearchBar = (props: NonNullable<typeof mockSearch>) => {
    useEffect(() => {
      mockSearch = props;
      return () => {
        mockSearch = null;
      };
    });
    return null;
  };
  return {
    Stack: { Screen, Toolbar, SearchBar },
    useRouter: () => ({ back: mockBack }),
    useIsFocused: () => true,
    usePreventRemove: (on: boolean, onBack: () => void) => {
      useEffect(() => {
        mockPrevented = { on, onBack };
      });
      return () => {};
    },
  };
});
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/services", () => ({
  backend: {
    servingTeamRoster: jest.fn(),
    servingAssign: jest.fn(),
    servingSetMember: jest.fn(),
    addMemberWithoutAccount: jest.fn(),
    inviteMemberWithoutAccount: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York", role: "member" } as Viewer;
const lead: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const person = (id: string, first: string, last: string, family_id: string | null = null, relationship: string | null = null) => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  family_id,
  relationship,
  has_login: true,
});
const roster: TeamRosterRead = {
  members: [
    { ...person("a", "Ava", "Sampleton"), is_leader: true },
    { ...person("h", "Henry", "Mockingham", "f1", "primary"), is_leader: false },
    { ...person("c", "Chloe", "Mockingham", "f1", "spouse"), is_leader: false },
  ],
  candidates: [{ ...person("i", "Isaac", "Seedly"), has_login: false }],
  coupleHouseholds: ["f1"],
  hiddenCount: 0,
};
const REQUEST = { teamId: "t1", teamName: "Serving Team", date: "2026-11-08", today: "2026-11-04", currentIds: [] as string[] };

async function open(over: { request?: Partial<typeof REQUEST & { signupId: string }>; group?: Partial<GroupMembership>; role?: string } = {}) {
  assignRequest.set({ ...REQUEST, ...over.request });
  await render(
    <GroupContext.Provider value={{ viewer: { ...viewer, role: over.role ?? "member" } as Viewer, group: { ...lead, ...over.group } }}>
      <AssignSheet />
    </GroupContext.Provider>,
  );
  await act(async () => {});
}
const saveOff = () => screen.getByLabelText("Save").props.accessibilityState.disabled;
const chosen = (name: string) => screen.getByLabelText(name).props.accessibilityState.selected;
const press = (label: string) => fireEvent.press(screen.getByLabelText(label));
const isServing = (message: string) => ({ teamId: "t1", result: { ok: true, message } });

beforeEach(() => {
  jest.clearAllMocks();
  mockFontScale = 1;
  sheetOutcome.set(null);
  b.servingTeamRoster.mockResolvedValue(roster);
  b.servingAssign.mockResolvedValue({ ok: true, message: "" });
  b.servingSetMember.mockResolvedValue({ ok: true, message: "Added." });
  b.addMemberWithoutAccount.mockResolvedValue({ added: true, id: "p1", errors: null });
  b.inviteMemberWithoutAccount.mockResolvedValue({ ok: true });
});

describe("Who's serving?", () => {
  it("puts one person on the date and leaves the answer for the team's page", async () => {
    await open();
    expect(mockTitle).toBe("Sun, Nov 8");
    expect(screen.getByText("Choose someone on Serving Team. We email them about the date. Choosing yourself sends no email.")).toBeTruthy();
    expect(saveOff()).toBe(true);
    await press("Save");
    expect(b.servingAssign).not.toHaveBeenCalled();
    await press("Ava Sampleton");
    expect(screen.queryByText("Both or one of them?")).toBeNull();
    await press("Save");
    expect(b.servingAssign).toHaveBeenCalledWith({ teamId: "t1", date: "2026-11-08", signupId: undefined }, ["a"]);
    expect(sheetOutcome.get()).toEqual(isServing("Ava Sampleton is serving on Nov 8."));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockPrevented.on).toBe(false);
  });

  it("asks both or one of them for a couple, both to start", async () => {
    await open();
    await press("Henry Mockingham");
    expect(screen.getByText("Both or one of them?")).toBeTruthy();
    await press("Save");
    expect(b.servingAssign).toHaveBeenCalledWith(expect.anything(), ["h", "c"]);
    expect(sheetOutcome.get()).toEqual(isServing("Henry & Chloe Mockingham are serving on Nov 8."));
  });

  it("opens on the couple on the date, and saves only a change", async () => {
    await open({ request: { signupId: "s1", currentIds: ["h", "c"] } });
    expect(chosen("Henry Mockingham")).toBe(true);
    expect(saveOff()).toBe(true);
    await fireEvent.press(screen.getByText("Just Chloe"));
    expect(saveOff()).toBe(false);
    await press("Save");
    expect(b.servingAssign).toHaveBeenCalledWith(expect.objectContaining({ signupId: "s1" }), ["c"]);
    expect(sheetOutcome.get()).toEqual(isServing("Chloe Mockingham is serving on Nov 8."));
  });

  it("opens on the one person on the date", async () => {
    await open({ request: { signupId: "s1", currentIds: ["a"] } });
    expect(chosen("Ava Sampleton")).toBe(true);
    expect(saveOff()).toBe(true);
  });

  it("lists the rest of the group only when asked, and adds the one chosen to the team first", async () => {
    await open();
    expect(screen.queryByText("Isaac Seedly")).toBeNull();
    await press("Choose from Group A");
    expect(screen.getByText("Not on Serving Team yet")).toBeTruthy();
    await press("Isaac Seedly, No account");
    expect(screen.getByText("We add them to Serving Team and put them on this date.")).toBeTruthy();
    await press("Save");
    expect(b.servingSetMember).toHaveBeenCalledWith({ id: "i", name: "Isaac Seedly" }, { id: "t1", name: "Serving Team" }, true);
    expect(b.servingAssign).toHaveBeenCalledWith(expect.anything(), ["i"]);
    expect(sheetOutcome.get()).toEqual(isServing("Isaac Seedly is serving on Nov 8."));
  });

  it("adds someone from the group to the team before changing a filled date to them", async () => {
    const order: string[] = [];
    b.servingSetMember.mockImplementation(async () => (order.push("team"), { ok: true, message: "Added." }));
    b.servingAssign.mockImplementation(async () => (order.push("date"), { ok: true, message: "" }));
    await open({ request: { signupId: "s1", currentIds: ["a"] } });
    await press("Choose from Group A");
    await press("Isaac Seedly, No account");
    await press("Save");
    expect(order).toEqual(["team", "date"]);
    expect(b.servingSetMember).toHaveBeenCalledWith({ id: "i", name: "Isaac Seedly" }, { id: "t1", name: "Serving Team" }, true);
    expect(b.servingAssign).toHaveBeenCalledWith({ teamId: "t1", date: "2026-11-08", signupId: "s1" }, ["i"]);
  });

  it("closes on someone who joined the team when the date failed, and says so on the team's page", async () => {
    b.servingAssign.mockResolvedValue({ ok: false, message: "Someone is already on that date." });
    await open();
    await press("Choose from Group A");
    await press("Isaac Seedly, No account");
    await press("Save");
    expect(sheetOutcome.get()?.result).toEqual({
      ok: false,
      message: "Added Isaac Seedly to Serving Team, but the date wasn't saved: Someone is already on that date.",
    });
    expect(mockBack).toHaveBeenCalled();
  });

  it("stays open and reads the roster again when joining the team fails", async () => {
    b.servingSetMember.mockResolvedValue({ ok: false, message: "Isaac Seedly is already on Serving Team." });
    await open();
    await press("Choose from Group A");
    await press("Isaac Seedly, No account");
    await press("Save");
    expect(await screen.findByText("Isaac Seedly is already on Serving Team.")).toBeTruthy();
    expect(b.servingTeamRoster).toHaveBeenCalledTimes(2);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("stays open with the reason when the date was taken, and has the page behind read again", async () => {
    b.servingAssign.mockResolvedValue({ ok: false, message: "Someone is already on that date." });
    await open();
    await press("Ava Sampleton");
    await press("Save");
    expect(await screen.findByText("Someone is already on that date.")).toBeTruthy();
    expect(sheetOutcome.get()).toEqual({ teamId: "t1", result: { ok: false, message: "" } });
    expect(mockBack).not.toHaveBeenCalled();
    expect(saveOff()).toBe(false);
  });

  it("moves someone who left the team to the rest of the group after a failed save, still chosen, and adds them back", async () => {
    b.servingAssign.mockResolvedValueOnce({ ok: false, message: "Couldn't add them to the date. You don't have permission to do that." });
    await open();
    await press("Ava Sampleton");
    const [ava, ...rest] = roster.members;
    b.servingTeamRoster.mockResolvedValue({ ...roster, members: rest, candidates: [...roster.candidates, ava] });
    await press("Save");
    expect(await screen.findByText("Not on Serving Team yet")).toBeTruthy();
    expect(chosen("Ava Sampleton")).toBe(true);
    expect(screen.getByText("We add them to Serving Team and put them on this date.")).toBeTruthy();
    await press("Save");
    expect(b.servingSetMember).toHaveBeenCalledWith({ id: "a", name: "Ava Sampleton" }, { id: "t1", name: "Serving Team" }, true);
    expect(sheetOutcome.get()).toEqual(isServing("Ava Sampleton is serving on Nov 8."));
  });

  it("chooses nobody once the person chosen has left the group", async () => {
    b.servingAssign.mockResolvedValueOnce({ ok: false, message: "Couldn't add them to the date. Try again." });
    await open();
    await press("Ava Sampleton");
    b.servingTeamRoster.mockResolvedValue({ ...roster, members: roster.members.slice(1) });
    await press("Save");
    expect(screen.queryByText("Ava Sampleton")).toBeNull();
    expect(saveOff()).toBe(true);
  });

  it("sends a double tap once, and does not close while saving", async () => {
    let answer: (result: ServingWriteResult) => void = () => {};
    b.servingAssign.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    await press("Ava Sampleton");
    const save = screen.getByLabelText("Save");
    await act(async () => {
      save.props.onPress();
      save.props.onPress();
    });
    expect(b.servingAssign).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Saving…")).toBeTruthy();
    expect(mockPrevented.on).toBe(true);
    await act(async () => answer({ ok: true, message: "" }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("has a search bar once the people come to more than 8, which finds people outside the team", async () => {
    await open();
    expect(mockSearch).toBeNull();
    const more = Array.from({ length: 5 }, (_, n) => person(`x${n}`, `Extra${n}`, "Person"));
    b.servingTeamRoster.mockResolvedValue({ ...roster, candidates: [...roster.candidates, ...more] });
    await open();
    expect(mockSearch?.placeholder).toBe("Search people");
    await act(async () => mockSearch?.onChangeText?.({ nativeEvent: { text: "isaac" } }));
    expect(screen.getAllByText("Isaac Seedly").length).toBeGreaterThan(0);
    await act(async () => mockSearch?.onChangeText?.({ nativeEvent: { text: "zzz" } }));
    expect(screen.getAllByText("No one matches your search.").length).toBeGreaterThan(0);
  });

  it("says no one is on the team, with and without Add someone new", async () => {
    b.servingTeamRoster.mockResolvedValue({ ...roster, members: [] });
    await open();
    expect(screen.getByText("No one is on this team yet. Add people under Team members first.")).toBeTruthy();
    await open({ role: "admin" });
    expect(screen.getByText("No one is on this team yet. Add someone new, or add people under Team members first.")).toBeTruthy();
  });

  it("offers to read the roster again when it can't be read", async () => {
    b.servingTeamRoster.mockRejectedValueOnce(new Error("down"));
    await open();
    expect(saveOff()).toBe(true);
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("Ava Sampleton")).toBeTruthy();
  });

  it("forgets the date once closed, and keeps a newer one", async () => {
    await open();
    await screen.unmount();
    expect(assignRequest.get()).toBeNull();

    await open();
    const newer = { ...REQUEST, date: "2026-11-15" };
    assignRequest.set(newer);
    await screen.unmount();
    expect(assignRequest.get()).toBe(newer);
  });

  it("asks for a date when it opens with none", async () => {
    assignRequest.set(null);
    await render(<AssignSheet />);
    await press("Close");
    expect(mockBack).toHaveBeenCalled();
  });
});

describe("Add someone new", () => {
  const type = (id: string, value: string) => fireEvent.changeText(screen.getByTestId(id), value);

  it.each([
    ["a team lead", {}, false],
    ["someone with Manage teams", { group: { permissions: ["teams"] } }, false],
    ["someone with Manage members", { group: { permissions: ["members"] } }, true],
    ["a leader", { group: { isLeader: true } }, true],
    ["a church admin", { role: "admin" }, true],
  ])("shows for %s: %#", async (_who, over, shown) => {
    await open(over);
    expect(!!screen.queryByText("Add someone new")).toBe(shown);
  });

  it("adds them, puts them on the date, and has the Directory read again", async () => {
    const before = rosterChanges.get();
    await open({ role: "admin" });
    await press("Add someone new");
    await press("Save");
    expect(screen.getByText("Enter a first name.")).toBeTruthy();
    expect(b.addMemberWithoutAccount).not.toHaveBeenCalled();
    await type("without-account-first", "Ruth");
    await type("without-account-last", "Rowe");
    expect(screen.queryByTestId("assign-invite")).toBeNull();
    await type("without-account-email", "ruth@example.test");
    expect(screen.getByTestId("assign-invite").props.value).toBe(true);
    await press("Save");
    expect(b.addMemberWithoutAccount).toHaveBeenCalledWith("g1", { firstName: "Ruth", lastName: "Rowe", email: "ruth@example.test", phone: "" });
    expect(sheetOutcome.get()).toEqual(isServing("Ruth Rowe is serving on Nov 8. We emailed them an invite to two42."));
    expect(rosterChanges.get()).toBe(before + 1);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("changes a filled date to the person added", async () => {
    await open({ role: "admin", request: { signupId: "s1", currentIds: ["a"] } });
    await press("Add someone new");
    await type("without-account-first", "Ruth");
    await type("without-account-last", "Rowe");
    await press("Save");
    expect(b.servingAssign).toHaveBeenCalledWith({ teamId: "t1", date: "2026-11-08", signupId: "s1" }, ["p1"]);
    expect(sheetOutcome.get()).toEqual(isServing("Ruth Rowe is serving on Nov 8."));
  });

  it("sends no invite once Invite them to two42 is off", async () => {
    await open({ role: "admin" });
    await press("Add someone new");
    await type("without-account-first", "Ruth");
    await type("without-account-last", "Rowe");
    await type("without-account-email", "ruth@example.test");
    await fireEvent(screen.getByTestId("assign-invite"), "valueChange", false);
    expect(screen.getByTestId("assign-invite").props.value).toBe(false);
    await press("Save");
    expect(b.inviteMemberWithoutAccount).not.toHaveBeenCalled();
    expect(sheetOutcome.get()).toEqual(isServing("Ruth Rowe is serving on Nov 8."));
  });

  it("stays on the form while the person is being added, whichever way back is tried", async () => {
    let answer: (added: { added: boolean; id?: string; errors: null }) => void = () => {};
    b.addMemberWithoutAccount.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open({ role: "admin" });
    await press("Add someone new");
    await type("without-account-first", "Ruth");
    await type("without-account-last", "Rowe");
    await press("Save");
    expect(screen.getByLabelText("Back").props.accessibilityState.disabled).toBe(true);
    expect(mockPrevented.on).toBe(true);
    await act(async () => mockPrevented.onBack?.());
    expect(screen.getByTestId("without-account-first")).toBeTruthy();
    await act(async () => answer({ added: true, id: "p1", errors: null }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("lists everyone again after Add someone new, whatever was searched before it", async () => {
    const more = Array.from({ length: 5 }, (_, n) => person(`x${n}`, `Extra${n}`, "Person"));
    b.servingTeamRoster.mockResolvedValue({ ...roster, candidates: [...roster.candidates, ...more] });
    await open({ role: "admin" });
    await act(async () => mockSearch?.onChangeText?.({ nativeEvent: { text: "isaac" } }));
    expect(screen.queryByText("Ava Sampleton")).toBeNull();
    await press("Add someone new");
    await press("Back");
    expect(screen.getByText("Ava Sampleton")).toBeTruthy();
  });

  it("keeps the form open with a refused add beside its field", async () => {
    b.addMemberWithoutAccount.mockResolvedValue({ added: false, errors: { firstName: "Could not add this member." } });
    await open({ role: "admin" });
    await press("Add someone new");
    await type("without-account-first", "Ruth");
    await type("without-account-last", "Rowe");
    await press("Save");
    expect(await screen.findByText("Could not add this member.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    expect(saveOff()).toBe(false);
  });

  it("closes on an add that got no answer, so it is not sent again", async () => {
    b.addMemberWithoutAccount.mockResolvedValue({ added: false, unknown: true, errors: null });
    await open({ role: "admin" });
    await press("Add someone new");
    await type("without-account-first", "Ruth");
    await type("without-account-last", "Rowe");
    await press("Save");
    expect(sheetOutcome.get()?.result).toEqual({
      ok: false,
      message: "Couldn't confirm that Ruth Rowe was added. Check the Directory before you add them again.",
    });
    expect(mockBack).toHaveBeenCalled();
    // Still on screen when another page opened over it: nothing sends it again.
    await press("Save");
    expect(b.addMemberWithoutAccount).toHaveBeenCalledTimes(1);
  });

  it("offers the person already in the group instead, back on the list with them chosen", async () => {
    await open({ role: "admin" });
    await press("Add someone new");
    await type("without-account-first", "isaac");
    await type("without-account-last", "Seedly");
    expect(screen.getByText("Isaac Seedly is already in Group A.")).toBeTruthy();
    await press("Use Isaac Seedly instead");
    expect(chosen("Isaac Seedly, No account")).toBe(true);
    await press("Save");
    expect(b.addMemberWithoutAccount).not.toHaveBeenCalled();
    expect(b.servingAssign).toHaveBeenCalledWith(expect.anything(), ["i"]);
  });

  it("goes back to the list from Back and from Android's back button, keeping what was typed", async () => {
    await open({ role: "admin" });
    await press("Add someone new");
    await type("without-account-first", "Ruth");
    expect(mockPrevented.on).toBe(true);
    await act(async () => mockPrevented.onBack?.());
    expect(screen.getByText("Ava Sampleton")).toBeTruthy();
    expect(mockPrevented.on).toBe(false);
    await press("Add someone new");
    expect(screen.getByTestId("without-account-first").props.value).toBe("Ruth");
    await press("Back");
    expect(screen.getByLabelText("Cancel")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe("at the largest text size", () => {
  const LONG = "Bartholomew-Featherstone";
  // Jest does no layout, so this pins what cuts text off: a line limit, text held at one size, or a fixed height.
  const uncut = () => {
    const texts = screen.container.queryAll((node) => node.type === "Text");
    expect(texts).not.toHaveLength(0);
    for (const text of texts) {
      expect(text.props.numberOfLines).toBeUndefined();
      expect(text.props.allowFontScaling).not.toBe(false);
      expect(text.props.adjustsFontSizeToFit).toBeFalsy();
      for (let box: typeof text | null = text; box; box = box.parent) {
        const style = StyleSheet.flatten(box.props.style) ?? {};
        // The photo circle holds only initials, and keeps its size.
        if (style.width === 40 && style.height === 40) break;
        expect(style.height).toBeUndefined();
        expect(style.maxHeight).toBeUndefined();
      }
    }
  };

  beforeEach(() => {
    mockFontScale = 3.12;
    b.servingTeamRoster.mockResolvedValue({
      ...roster,
      members: [
        { ...person("h", "Maximiliana", LONG, "f1", "primary"), is_leader: false },
        { ...person("c", "Christopher", LONG, "f1", "spouse"), is_leader: false },
      ],
    });
  });

  it("stacks each person under their photo and wraps the couple's choices, with nothing cut off", async () => {
    await open();
    await press("Choose from Group A");
    await press(`Maximiliana ${LONG}`);
    const both = screen.getByText(`Maximiliana & Christopher ${LONG}`);
    const choices = both.parent!.parent!;
    expect(StyleSheet.flatten(choices.props.style)).toMatchObject({ flexWrap: "wrap" });
    // Corners rounder than this cut into the first letters of a label on several lines.
    expect(StyleSheet.flatten(both.parent!.props.style)).toMatchObject({ borderRadius: 22, paddingVertical: 8 });
    const beside = screen.getByText(`Maximiliana ${LONG}`).parent!.parent!;
    expect(StyleSheet.flatten(beside.props.style)).toMatchObject({ flexDirection: "column" });
    uncut();
  });

  it("cuts nothing off in Add someone new", async () => {
    await open({ role: "admin" });
    await press("Add someone new");
    await fireEvent.changeText(screen.getByTestId("without-account-first"), "Maximiliana");
    await fireEvent.changeText(screen.getByTestId("without-account-last"), LONG);
    await fireEvent.changeText(screen.getByTestId("without-account-email"), "max@example.test");
    expect(screen.getByText(`Use Maximiliana ${LONG} instead`)).toBeTruthy();
    uncut();
  });
});
