import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";

import type { SupperClubRead } from "@/data/supperTypes";
import { DEMO_GROUPS } from "@/demo/seedPeople";
import { DEMO_ABOUT_HOSTING, DEMO_SUPPER } from "@/demo/supperClub";
import { NextSupperCard } from "@/screens/homeCards/NextSupperCard";
import { backend } from "@/services";

import { BringListScreen, MoveSupperScreen, SupperLengthScreen } from "./HostScreens";
import { SignUpScreen } from "./SignUpScreen";
import { SupperClubScreen } from "./SupperClubScreen";
import { supperSession } from "./supperSession";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockState = { me: "a0000000-0000-0000-0000-000000000101", group: 0, isLeader: false };

jest.mock("expo-router", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  const Toolbar = ({ children }: { children: React.ReactNode }) => children;
  Toolbar.Button = function ToolbarButton(props: { children: string; onPress: () => void; disabled?: boolean }) {
    return (
      <Pressable accessibilityRole="button" disabled={props.disabled} onPress={props.onPress}>
        <Text>{props.children}</Text>
      </Pressable>
    );
  };
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack, navigate: mockPush }),
    useFocusEffect: () => {},
    useIsFocused: () => true,
  };
});
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("expo-calendar", () => ({}));
jest.mock("@expo/ui/community/datetime-picker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View {...props} /> };
});
jest.mock("@/services", () => {
  const { createDemoSupper } = jest.requireActual("@/demo/supperClub");
  return { backend: createDemoSupper(() => mockState.me) };
});
jest.mock("@/member/GroupContext", () => {
  const { DEMO_GROUPS: groups } = jest.requireActual("@/demo/seedPeople");
  return {
    useGroup: () => ({
      viewer: { userId: mockState.me, orgId: "o1", timeZone: "America/New_York" },
      group: { groupId: groups[mockState.group].id, name: "", isLeader: mockState.isLeader, permissions: [], color: "" },
    }),
  };
});

const person = (n: number) => `a0000000-0000-0000-0000-000000000${n}`;
const as = (n: number, group = 0, isLeader = false) => Object.assign(mockState, { me: person(n), group, isLeader });

beforeEach(() => {
  jest.clearAllMocks();
  supperSession.say(null);
});

describe("Supper club page", () => {
  it("shows a guest their suppers and the way to reply", async () => {
    as(101);
    await render(<SupperClubScreen />);
    expect(await screen.findByText("Winter suppers")).toBeTruthy();
    expect(screen.getByText("YOUR NEXT SUPPER")).toBeTruthy();
    expect(screen.getAllByText("Henry and Chloe").length).toBeGreaterThan(0);
    expect(screen.getByText("Dessert")).toBeTruthy();
    expect(screen.getByText("Calendar link")).toBeTruthy();
    expect(screen.queryByText("Manage rotation")).toBeNull();
  });

  it("offers sign-up while sign-ups are open, and the leader the web's tools", async () => {
    as(116, 1, true);
    await render(<SupperClubScreen />);
    await fireEvent.press(await screen.findByTestId("supper-sign-up"));
    expect(mockPush).toHaveBeenCalledWith(`/g/${DEMO_GROUPS[1].id}/group/supper-club/sign-up`);
    expect(screen.getByTestId("supper-manage")).toBeTruthy();
  });

  it("offers the waiting list to someone without a table", async () => {
    as(105);
    await render(<SupperClubScreen />);
    expect(await screen.findByText("You're not at a table for this rotation.")).toBeTruthy();
    expect(screen.getAllByText("Join the waiting list").length).toBeGreaterThan(0);
  });
});

// Before the forms below, which leave their sign-ups in the suite's one demo Supper club.
describe("About hosting", () => {
  const [A, B] = DEMO_GROUPS.map((g) => DEMO_ABOUT_HOSTING[g.id]);
  const real = backend.supperClub;
  /** The page or form read with this change to what the demo gives. */
  const reads = (change: (read: SupperClubRead) => Partial<SupperClubRead>) =>
    jest.spyOn(backend, "supperClub").mockImplementation(async (...args) => {
      const read = await real(...args);
      return { ...read, ...change(read) };
    });
  /** The phone reports the form's text as this many lines, each 24 points tall. */
  const draws = (count: number) =>
    fireEvent(screen.getByText(B), "textLayout", {
      nativeEvent: { lines: Array.from({ length: count }, (_, i) => ({ y: i * 24, height: 24 })) },
    });
  afterEach(() => jest.restoreAllMocks());

  it.each<[string, number, number, (read: SupperClubRead) => Partial<SupperClubRead>]>([
    ["no rotation", 105, 0, () => ({ rotation: null, data: null })],
    ["a draft", 105, 0, (r) => ({ rotation: { ...r.rotation!, status: "draft" }, data: null })],
    ["sign-ups open", 118, 1, () => ({})],
    ["sign-ups closed", 118, 1, (r) => ({ rotation: { ...r.rotation!, signup_closes_on: "2020-01-01" }, groupPeople: null })],
    ["no table", 105, 0, () => ({})],
    ["the waiting list", 108, 0, () => ({})],
    ["a table", 101, 0, () => ({})],
    ["an ended rotation", 101, 0, (r) => ({ rotation: { ...r.rotation!, status: "ended" } })],
  ])("shows in full, last on the page, with %s", async (_, who, group, change) => {
    as(who, group);
    reads(change);
    await render(<SupperClubScreen />);
    const section = await screen.findByTestId("about-hosting");
    expect(within(section).getByRole("header", { name: "About hosting" })).toBeTruthy();
    const text = within(section).getByText(group === 0 ? A : B);
    expect(text.props.numberOfLines).toBeUndefined();
    expect(screen.queryByText("Read more")).toBeNull();
    expect(section.parent!.children.at(-1)).toBe(section);
  });

  it("shows four lines above I can host, then all of a longer text for good", async () => {
    as(118, 1);
    await render(<SignUpScreen waitlist={false} />);
    const preview = await screen.findByTestId("about-hosting-preview");
    const siblings = preview.parent!.children;
    expect(within(siblings[siblings.indexOf(preview) + 1] as typeof preview).getByLabelText("I can host")).toBeTruthy();
    const shown = () => screen.getByTestId("about-hosting-text");

    await draws(4);
    expect(shown()).not.toHaveStyle({ overflow: "hidden" });
    expect(screen.queryByText("Read more")).toBeNull();
    await draws(5);
    expect(shown()).toHaveStyle({ height: 96, overflow: "hidden" });
    expect(within(preview).getByText(B).parent).toHaveStyle({ position: "absolute" });
    await fireEvent.press(screen.getByText("Read more"));
    expect(shown()).not.toHaveStyle({ overflow: "hidden" });
    await draws(9);
    expect(shown()).not.toHaveStyle({ overflow: "hidden" });
    expect(screen.queryByText(/^(Read|Show) (more|less)$/)).toBeNull();
  });

  it.each([null, "", " \n "])("shows nothing on the page or the form for %j", async (aboutHosting) => {
    as(118, 1);
    reads(() => ({ aboutHosting }));
    const page = await render(<SupperClubScreen />);
    await screen.findByText("Spring suppers");
    expect(screen.queryByText("About hosting")).toBeNull();
    await page.unmount();
    await render(<SignUpScreen waitlist={false} />);
    await screen.findByLabelText("I can host");
    expect(screen.queryByText("About hosting")).toBeNull();
    expect(screen.queryByText("Read more")).toBeNull();
  });

  it("leaves it out of the waiting-list form", async () => {
    as(105);
    await render(<SignUpScreen waitlist />);
    expect(await screen.findByText("Tell the leader about any food needs.")).toBeTruthy();
    expect(screen.queryByText("About hosting")).toBeNull();
  });
});

describe("Sign-up form", () => {
  it("signs up and tells the page", async () => {
    as(116, 1, true);
    await render(<SignUpScreen waitlist={false} />);
    expect(await screen.findByText("Kids aren't seated; sign up the adults coming.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Sign up"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(supperSession.get().notice).toEqual({ kind: "success", text: "You're signed up." });
  });

  it("asks a host for a street address before it saves", async () => {
    as(118, 1);
    await render(<SignUpScreen waitlist={false} />);
    await fireEvent(await screen.findByLabelText("I can host"), "valueChange", true);
    await fireEvent.changeText(screen.getByLabelText("Street address"), "");
    await fireEvent.press(screen.getByText("Sign up"));
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByText("Enter the address for the suppers.")).toBeTruthy();
  });

  it("says sign-ups are closed once the tables are published", async () => {
    as(105);
    await render(<SignUpScreen waitlist={false} />);
    expect(await screen.findByText("Sign-ups are closed.")).toBeTruthy();
  });

  it("joins the waiting list", async () => {
    as(105);
    await render(<SignUpScreen waitlist />);
    expect(await screen.findByText("Tell the leader about any food needs.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Join"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(supperSession.get().notice?.text).toBe("You're on the waiting list.");
  });
});

// The suite shares one demo Supper club, so the card is read before a host moves the supper.
describe("Home's next supper card", () => {
  it("shows the host, the address, the reply and what to bring", async () => {
    as(101);
    await render(<NextSupperCard />);
    expect(await screen.findByText("YOUR NEXT SUPPER")).toBeTruthy();
    expect(screen.getByText("Henry and Chloe")).toBeTruthy();
    expect(screen.getByText("Dessert")).toBeTruthy();
    await fireEvent.press(screen.getByText("Open Supper club"));
    expect(mockPush).toHaveBeenCalledWith(`/g/${DEMO_GROUPS[0].id}/group/supper-club`, { withAnchor: true });
  });

  it("shows nothing to someone with no supper coming", async () => {
    as(108);
    const next = jest.spyOn(backend, "nextSupper");
    await render(<NextSupperCard />);
    await waitFor(() => expect(next).toHaveBeenCalled());
    expect(screen.queryByTestId("next-supper-card")).toBeNull();
  });
});

describe("Host screens", () => {
  it("moves the supper to the picked instant", async () => {
    as(111);
    const move = jest.spyOn(backend, "supperMove");
    await render(<MoveSupperScreen supperId={DEMO_SUPPER.nextSupper} />);
    const picker = await screen.findByTestId("supper-move-picker");
    expect(picker.props.timeZoneName).toBe("America/New_York");
    await fireEvent(picker, "valueChange", {}, new Date("2031-01-05T23:30:00.000Z"));
    await fireEvent.press(screen.getByText("Save date"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(move).toHaveBeenCalledWith(DEMO_SUPPER.nextSupper, "2031-01-05T23:30:00.000Z");
    expect(supperSession.get().notice?.kind).toBe("success");
  });

  it("won't open for someone who can't change the supper", async () => {
    as(109);
    await render(<SupperLengthScreen supperId={DEMO_SUPPER.nextSupper} />);
    expect(await screen.findByText("This supper can't be changed any more.")).toBeTruthy();
  });

  it("saves a new length", async () => {
    as(111);
    await render(<SupperLengthScreen supperId={DEMO_SUPPER.nextSupper} />);
    await fireEvent.press(await screen.findByText("3 hours"));
    await fireEvent.press(screen.getByText("Save length"));
    await waitFor(() => expect(supperSession.get().notice?.text).toBe("Length saved."));
  });
});

describe("What guests bring", () => {
  it("sends only what is still unsaved when a save that landed in part is tried again", async () => {
    as(111);
    const real = backend.supperSaveBringList;
    const save = jest.spyOn(backend, "supperSaveBringList");
    // The cleared item lands and the new one does not.
    save.mockImplementationOnce(async (viewer, sent) => {
      await real(viewer, { ...sent, items: [] });
      return { ok: false, message: "Couldn't save what guests bring. Try again.", changed: true };
    });
    await render(<BringListScreen supperId={DEMO_SUPPER.nextSupper} />);
    await fireEvent.press(within(await screen.findByLabelText("Ava and Noah")).getByText("Nothing"));
    await fireEvent.press(within(screen.getByLabelText("Grace and Owen")).getByText("Salad"));
    await fireEvent.press(screen.getByText("Save list"));
    expect(await screen.findByText("Couldn't save what guests bring. Try again.")).toBeTruthy();
    expect(save.mock.calls[0][1]).toMatchObject({ items: [{ item: "Salad" }], cleared: [expect.any(String)] });

    // Save list stays off until the stored list has been read again.
    await waitFor(async () => {
      await fireEvent.press(screen.getByText("Save list"));
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(save.mock.calls[1][1]).toMatchObject({ items: [{ item: "Salad" }], cleared: [] });
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(supperSession.get().notice?.text).toBe("Saved what guests bring.");
  });
});

describe("What guests bring after a failed reread", () => {
  it("keeps Save list off until the list is read again", async () => {
    as(111);
    const save = jest.spyOn(backend, "supperSaveBringList").mockResolvedValueOnce({
      ok: false,
      message: "Couldn't save what guests bring. Try again.",
      changed: true,
    });
    await render(<BringListScreen supperId={DEMO_SUPPER.nextSupper} />);
    await fireEvent.press(within(await screen.findByLabelText("Grace and Owen")).getByText("Salad"));
    const read = jest.spyOn(backend, "supperClub").mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText("Save list"));
    const reload = await screen.findByTestId("bring-reload");
    expect(read).toHaveBeenCalled();

    await fireEvent.press(screen.getByText("Save list"));
    expect(save).toHaveBeenCalledTimes(1);

    await fireEvent.press(reload);
    await waitFor(() => expect(screen.queryByTestId("bring-reload")).toBeNull());
    await fireEvent.press(screen.getByText("Save list"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  });
});

describe("Replies", () => {
  const chosen = (label: string) => screen.queryAllByRole("tab", { name: label, selected: true }).length;

  it("shows what the next read brings over a reply tapped on this phone", async () => {
    as(101);
    const viewer = { userId: person(101), orgId: "o1", timeZone: "America/New_York" } as Parameters<typeof backend.supperReply>[0];
    await backend.supperReply(viewer, DEMO_SUPPER.nextSupper, person(102), "not_going");
    await render(<SupperClubScreen />);
    const card = await screen.findByTestId(new RegExp(`^supper-${DEMO_SUPPER.nextSupper}`));
    await waitFor(() => expect(chosen("Not going")).toBe(1));
    const before = chosen("Going");

    await fireEvent.press(within(card).getAllByText("Going")[1]);
    await waitFor(() => expect(chosen("Not going")).toBe(0));
    expect(chosen("Going")).toBe(before + 1);

    // Their partner answers for themself on another phone, and the page reads again.
    await backend.supperReply(viewer, DEMO_SUPPER.nextSupper, person(102), "not_going");
    await act(async () => supperSession.wrote(null));
    await waitFor(() => expect(chosen("Not going")).toBe(1));
    expect(chosen("Going")).toBe(before);
  });

  it("shows the next read after a save even when it brings the replies of the read before", async () => {
    as(101);
    const viewer = { userId: person(101), orgId: "o1", timeZone: "America/New_York" } as Parameters<typeof backend.supperReply>[0];
    const save = backend.supperReply;
    await save(viewer, DEMO_SUPPER.nextSupper, person(102), "not_going");
    // The save lands, and their partner changes it back on another phone before this page reads again.
    const racing = jest.spyOn(backend, "supperReply").mockImplementation(async (...args) => {
      const result = await save(...args);
      await save(viewer, DEMO_SUPPER.nextSupper, person(102), "not_going");
      return result;
    });
    await render(<SupperClubScreen />);
    const card = await screen.findByTestId(new RegExp(`^supper-${DEMO_SUPPER.nextSupper}`));
    await waitFor(() => expect(chosen("Not going")).toBe(1));

    await fireEvent.press(within(card).getAllByText("Going")[1]);
    await waitFor(() => expect(racing).toHaveBeenCalled());
    await waitFor(() => expect(chosen("Not going")).toBe(1));
    racing.mockRestore();
  });

  it("keeps a newer read's reply when a save started before it is refused", async () => {
    as(101);
    const viewer = { userId: person(101), orgId: "o1", timeZone: "America/New_York" } as Parameters<typeof backend.supperReply>[0];
    const save = backend.supperReply;
    await save(viewer, DEMO_SUPPER.nextSupper, person(102), "going");
    let refuse = () => {};
    const pending = jest.spyOn(backend, "supperReply").mockImplementation(
      () => new Promise((resolve) => (refuse = () => resolve({ ok: false, message: "Couldn't save the reply. Try again." }))),
    );
    await render(<SupperClubScreen />);
    const card = await screen.findByTestId(new RegExp(`^supper-${DEMO_SUPPER.nextSupper}`));
    await waitFor(() => expect(chosen("Not going")).toBe(0));

    await fireEvent.press(within(card).getAllByText("Not going")[1]);
    await waitFor(() => expect(chosen("Not going")).toBe(1));

    // Their partner says the same on another phone, and the page reads again before the save here fails.
    await save(viewer, DEMO_SUPPER.nextSupper, person(102), "not_going");
    await act(async () => supperSession.wrote(null));
    await act(async () => refuse());
    await waitFor(() => expect(supperSession.get().notice).toMatchObject({ kind: "error" }));
    expect(chosen("Not going")).toBe(1);
    pending.mockRestore();
  });
});
