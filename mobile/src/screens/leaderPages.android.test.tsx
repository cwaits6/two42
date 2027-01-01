import type { DatePickerDialogProps, TimePickerDialogProps } from "@expo/ui/jetpack-compose";
import { act, fireEvent, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { AccessibilityInfo, Alert, BackHandler, Keyboard, StyleSheet, View, type HostInstance } from "react-native";

import type { Backend } from "@/data/backend";
import { backend } from "@/services";
import { palette } from "@/theme/palette";
import { space } from "@/theme/tokens";
import { LightPages } from "@/theme/useColors";
import { sheetRequest } from "@/ui/actionSheet.android";

import { drawn, drawnNow } from "./firstRunPages.testkit";
import { Notice as SettingsNotice } from "./groupSettings/Notice";
import { shell } from "./leaderPages.mocks";
import { answering, failing, leaderPage, LEADER_PAGES, opened, seeded, signInLeader, waiting, type LeaderPage } from "./leaderPages.testkit";
import { MemberSinceFields } from "./MemberSinceFields";
import { Notice as ServingNotice } from "./serving/Notice";
import { Notice as PageNotice } from "./supperClub/Notice";

type Dialog = DatePickerDialogProps | TimePickerDialogProps;
let mockDialog: { step: "date" | "time"; props: Dialog } | null = null;
jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("@/theme/useColors", () => jest.requireActual("@/theme/useColors.android"));
jest.mock("@/ui/KeyboardSpace", () => jest.requireActual("@/ui/KeyboardSpace.android"));
jest.mock("@/ui/PageBody", () => jest.requireActual("@/ui/PageBody.android"));
jest.mock("@/ui/actionSheet", () => jest.requireActual("@/ui/actionSheet.android"));
jest.mock("@/ui/AddFab", () => jest.requireActual("@/ui/AddFab.android"));
jest.mock("@/ui/ColorPickerField", () => jest.requireActual("@/ui/ColorPickerField.android"));
jest.mock("@/ui/DatePicker", () => jest.requireActual("@/ui/DatePicker.android"));
jest.mock("@/ui/FormTitle", () => jest.requireActual("@/ui/FormTitle.android"));
jest.mock("expo-router", () => jest.requireActual("./leaderPages.mocks").router);
jest.mock("expo-notifications", () => ({}));
jest.mock("@/services", () => jest.requireActual("./leaderPages.mocks").fixtureServices());
jest.mock("@/member/MemberContext", () => ({ useMember: () => jest.requireActual("./leaderPages.mocks").shell.member }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => jest.requireActual("./leaderPages.mocks").shell.window,
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 30, bottom: 24, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 360, height: 640 }),
}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "key-1" }));
jest.mock("expo-image", () => ({ Image: jest.requireActual("./leaderPages.mocks").nativeView("image") }));
jest.mock("expo-symbols", () => ({ SymbolView: jest.requireActual("./leaderPages.mocks").nativeView("symbol") }));
jest.mock("@expo/ui/jetpack-compose", () => ({
  Host: jest.requireActual("./leaderPages.mocks").nativeView("dialog"),
  DatePickerDialog: (props: Dialog) => {
    mockDialog = { step: "date", props };
    return null;
  },
  TimePickerDialog: (props: Dialog) => {
    mockDialog = { step: "time", props };
    return null;
  },
}));

const SMALL_PHONE = { width: 360, height: 640, scale: 2, fontScale: 1 };
const mode = jest.spyOn(ReactNative, "useColorScheme");
let said: jest.SpyInstance;
let asked: jest.SpyInstance;
let backs: (() => boolean | null | undefined)[] = [];

beforeAll(signInLeader);
beforeEach(() => {
  jest.clearAllMocks();
  shell.window = SMALL_PHONE;
  mode.mockReturnValue("light");
  mockDialog = null;
  backs = [];
  said = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  asked = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_name, listener) => {
    backs.push(listener as () => boolean | null | undefined);
    return { remove: () => (backs = backs.filter((held) => held !== listener)) };
  });
});
afterEach(async () => {
  await act(async () => sheetRequest.get()?.answer());
  for (const spy of [said, asked]) spy.mockRestore();
});

type Drawn = ReturnType<typeof screen.container.queryAll>[number];
const styleOf = (view: Drawn) => StyleSheet.flatten(view.props.style) ?? {};
const open = (name: string) => drawn(opened(leaderPage(name)));
const press = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
/** The phone's own Back: whether the page took it. */
const systemBack = async () => {
  let taken: boolean | null | undefined = false;
  await act(async () => {
    taken = backs.at(-1)?.();
  });
  return !!taken;
};
const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
/** What TalkBack was given to say, once the wait for a closing sheet is over. */
const spoken = async () => {
  await wait(650);
  return said.mock.calls.map(([words]) => words);
};
const choose = async (label: string) => {
  const request = sheetRequest.get()!;
  await act(async () => request.answer(request.options.options.indexOf(label)));
};

const typeEmail = async () => fireEvent.changeText(screen.getByTestId("member-invite-email"), "ann.lee@example.test");
const chooseAccount = async () => {
  await fireEvent.changeText(screen.getByTestId("link-account-search"), seeded.person.last_name!);
  await fireEvent.press(screen.getAllByTestId(/^link-account-[0-9a-f]{8}-/)[0]);
};

/** A page in each of its states, one after the other. */
async function eachState(page: LeaderPage, check: (state: string) => void) {
  await drawn(opened(page));
  check("ready");
  if (!page.read) return;
  const states: [string, () => jest.SpyInstance][] = [
    ["loading", () => waiting(page.read!)],
    ["failed", () => failing(page.read!)],
  ];
  if (page.empty !== undefined) states.push(["empty", () => answering(page.read!, page.empty)]);
  for (const [state, answer] of states) {
    const read = answer();
    await drawn(opened(page));
    check(state);
    read.mockRestore();
  }
}

const onlyIn = (scheme: "light" | "dark") => {
  const other = new Set(Object.values(palette[scheme === "light" ? "dark" : "light"]));
  return Object.values(palette[scheme]).filter((color) => !other.has(color));
};

const PAGES = LEADER_PAGES.filter(([, page]) => !page.part);
const PARTS = LEADER_PAGES.filter(([, page]) => page.part);

/** The check on a chosen light color is Espresso in either mode: the color under it is the leader's, not the mode's. */
const ON_A_COLOR: Record<string, string[]> = { "Edit label": [palette.light.espresso] };

describe.each(PAGES)("the Android %s page", (name, page) => {
  it("draws in dark with none of the light colors, in every state", async () => {
    mode.mockReturnValue("dark");
    await eachState(page, (state) => {
      const lines = drawnNow();
      const light = onlyIn("light").filter((color) => lines.includes(color));
      expect([state, light]).toEqual([state, state === "ready" ? (ON_A_COLOR[name] ?? []) : []]);
      // Once read, Edit About is a stack of its own, with nothing to draw here.
      if (lines) expect(lines).toContain(palette.dark.paper);
    });
  });
});

it.each<[string, () => Promise<unknown>, string]>([
  ["Edit member without an account", async () => fireEvent.changeText(screen.getByLabelText(/^First name/), "Patrick"), "Save your changes first."],
  ["Invite to two42", () => press("Send invite"), "Enter a valid email address."],
  ["Link to account", chooseAccount, "Account"],
])("draws %s in dark with none of the light colors once it is used", async (name, use, words) => {
  mode.mockReturnValue("dark");
  await open(name);
  await use();
  expect(screen.getByText(words)).toBeTruthy();
  const lines = drawnNow();
  expect(onlyIn("light").filter((color) => lines.includes(color))).toEqual([]);
});

describe.each(PARTS)("%s, on a page that is still light", (_name, { page }) => {
  it("stays light in dark mode", async () => {
    mode.mockReturnValue("dark");
    const lines = await drawn(<LightPages>{opened({ page })}</LightPages>);
    expect(onlyIn("dark").filter((color) => lines.includes(color))).toEqual([]);
  });

  it("is ready for a page that follows the mode", async () => {
    mode.mockReturnValue("dark");
    const lines = await drawn(opened({ page }));
    expect(onlyIn("light").filter((color) => lines.includes(color))).toEqual([]);
  });
});

const CONTROLS = ["button", "link", "tab", "radio", "checkbox", "switch"];

it.each(LEADER_PAGES)("has only targets at least 48 dp each way on the Android %s", async (_name, page) => {
  await drawn(opened(page));
  const targets = screen.container.queryAll(
    (view) => (CONTROLS.includes(view.props.accessibilityRole) || view.type === "TextInput" || /switch/i.test(view.type)) && view.props.testID !== "toolbar-button",
  );
  const small = targets.filter((view) => {
    const { minHeight = 0, height = 0, minWidth = 0, width = 0, flexDirection } = styleOf(view);
    // A box, a row and a tab with words are as wide as their card or their words and padding.
    const wide = view.type === "TextInput" || flexDirection === "row" || ["tab", "checkbox"].includes(view.props.accessibilityRole) || view.props.testID?.startsWith("teams-team-");
    const high = view.props.testID?.startsWith("teams-team-") || Math.max(Number(minHeight), Number(height)) >= 48;
    return !high || !(wide || Math.max(Number(minWidth), Number(width)) >= 48);
  });
  expect(small.map((view) => [view.props.accessibilityLabel, styleOf(view)])).toEqual([]);
});

describe("a row's actions", () => {
  it("are all behind a visible button on Teams", async () => {
    await open("Teams");
    const menus = [];
    for (const button of screen.getAllByLabelText(/^Actions for /)) {
      await fireEvent.press(button);
      menus.push(sheetRequest.get()!.options.options);
    }
    expect(menus).toEqual([
      ["Members", "Team settings", "Team permissions", "Edit", "Move down", "Cancel"],
      ["Members", "Team settings", "Team permissions", "Edit", "Move up", "Move down", "Cancel"],
      ["Members", "Team permissions", "Edit", "Move up", "Cancel"],
    ]);
  });

  it("are all behind a visible button on Labels and Edit About, with the one that removes marked", async () => {
    await open("Labels");
    await fireEvent.press(screen.getAllByLabelText(/^Actions for /)[0]);
    expect(sheetRequest.get()!.options).toMatchObject({ options: ["Edit", "Delete", "Cancel"], destructiveButtonIndex: 1 });
    await open("Edit About");
    const rows = screen.getAllByLabelText(/^Actions for /);
    expect(rows).toHaveLength(seeded.about.leaders.length);
    await fireEvent.press(rows[0]);
    const { options, destructiveButtonIndex } = sheetRequest.get()!.options;
    expect(options[destructiveButtonIndex as number]).toMatch(/^Remove/);
  });

  it("are behind Member actions on a person's page", async () => {
    await open("member actions");
    await fireEvent.press(screen.getByTestId("member-menu"));
    expect(sheetRequest.get()!.options.options).toEqual(expect.arrayContaining(["Edit member", "Cancel"]));
  });

  it("do nothing when the sheet is closed", async () => {
    const move = jest.spyOn(backend as Backend, "servingMoveTeam");
    await open("Teams");
    await fireEvent.press(screen.getAllByLabelText(/^Actions for /)[1]);
    await act(async () => sheetRequest.get()!.answer());
    expect(sheetRequest.get()).toBeNull();
    expect([move.mock.calls, shell.router.push.mock.calls]).toEqual([[], []]);
    move.mockRestore();
  });
});

describe("moving a row", () => {
  const teams = () => screen.getAllByLabelText(/^Actions for /).map((button) => button.props.accessibilityLabel.replace("Actions for ", ""));

  it("moves a team and says its name and new place, from the list read after it", async () => {
    await open("Teams");
    expect(teams()).toEqual(["Greeters", "Setup", "Meals"]);
    await press("Actions for Greeters");
    await choose("Move down");
    expect(await spoken()).toEqual(["Greeters, 2 of 3"]);
    expect(teams()).toEqual(["Setup", "Greeters", "Meals"]);
    said.mockClear();
    await press("Actions for Greeters");
    await choose("Move up");
    expect(await spoken()).toEqual(["Greeters, 1 of 3"]);
    expect(teams()).toEqual(["Greeters", "Setup", "Meals"]);
  });

  it("says the new place when a refresh lands between opening the menu and the move", async () => {
    await open("Teams");
    await press("Actions for Greeters");
    const [scroller] = screen.container.queryAll((view) => view.type === "RCTScrollView");
    const read = jest.spyOn(backend as Backend, "servingTeamsAdmin");
    await act(async () => scroller.props.refreshControl.props.onRefresh());
    expect(read).toHaveBeenCalledTimes(1);
    await choose("Move down");
    expect(await spoken()).toEqual(["Greeters, 2 of 3"]);
    await press("Actions for Greeters");
    await choose("Move up");
    expect(await spoken()).toEqual(["Greeters, 2 of 3", "Greeters, 1 of 3"]);
    read.mockRestore();
  });

  it("says no place when the list cannot be read after the move, then or later", async () => {
    await open("Teams");
    const read = failing("servingTeamsAdmin");
    await press("Actions for Setup");
    await choose("Move down");
    expect(await spoken()).toEqual([]);
    read.mockRestore();
    const [scroller] = screen.container.queryAll((view) => view.type === "RCTScrollView");
    await act(async () => scroller.props.refreshControl.props.onRefresh());
    expect(await spoken()).toEqual([]);
  });

  it("says only why when the move is refused, and no place", async () => {
    const message = "Couldn't reorder teams. Try again.";
    const moving = jest.spyOn(backend as Backend, "servingMoveTeam").mockResolvedValue({ ok: false, message });
    await open("Teams");
    const before = teams();
    await press("Actions for Greeters");
    await choose("Move down");
    expect(moving).toHaveBeenCalledTimes(1);
    expect(await spoken()).toEqual([message]);
    expect(teams()).toEqual(before);
    moving.mockRestore();
  });

  it("moves a leader on Edit About and says the name and new place", async () => {
    const { about } = seeded;
    seeded.about = { ...about, leaders: [...about.leaders, { ...about.leaders[0], profile_id: seeded.person.id, person: seeded.person as never }] };
    await open("Edit About");
    const [first, second] = screen.getAllByLabelText(/^Actions for /).map((button) => button.props.accessibilityLabel);
    const count = seeded.about.leaders.length;
    await press(first);
    await choose("Move down");
    expect(screen.getAllByLabelText(/^Actions for /).map((button) => button.props.accessibilityLabel).slice(0, 2)).toEqual([second, first]);
    await press(first);
    await choose("Move up");
    const name = first.replace("Actions for ", "");
    expect(await spoken()).toEqual([`${name}, 2 of ${count}`, `${name}, 1 of ${count}`]);
    seeded.about = about;
  });
});

describe("the color", () => {
  const colors = () => screen.getAllByRole("radio").map((choice) => choice.props.accessibilityLabel);
  const chosen = () =>
    screen.getAllByRole("radio").filter((choice) => choice.props.accessibilityState.selected).map((choice) => choice.props.accessibilityLabel);

  it("of a group outside the eight is a ninth choice until another is saved", async () => {
    const details = await backend.groupDetails(seeded.viewer, seeded.group.groupId);
    const read = answering("groupDetails", { ...details, fields: { ...details.fields, color: "#336699" } });
    const save = jest.spyOn(backend as Backend, "saveGroupDetails").mockResolvedValue({ ok: true });
    await open("Details");
    expect(colors()).toHaveLength(9);
    expect(chosen()).toEqual(["Color, #336699"]);
    await press("Blue");
    expect(chosen()).toEqual(["Blue"]);
    // Still on offer, so a leader can go back to it before saving.
    expect(colors()).toHaveLength(9);
    await press("Save");
    expect(save.mock.calls[0][2]).toMatchObject({ color: "#2e6f9e" });
    expect(screen.getByText("Group saved.")).toBeTruthy();
    expect(colors()).toHaveLength(8);
    expect(chosen()).toEqual(["Blue"]);
    read.mockRestore();
    save.mockRestore();
  });

  it("of a label is saved, and a label with none has no color marked", async () => {
    const save = jest.spyOn(backend as Backend, "addLabel").mockResolvedValue({ ok: true });
    await open("Add label");
    expect(chosen()).toEqual(["Clay"]);
    await press("No color");
    expect(chosen()).toEqual([]);
    await press("Teal");
    await fireEvent.changeText(screen.getByTestId("label-name"), "Tuesday table");
    await press("Add");
    expect(save.mock.calls[0].slice(2)).toEqual(["Tuesday table", "#2a7f86"]);
    save.mockRestore();
  });

  it("of a label outside the eight is a ninth choice", async () => {
    const read = answering("groupLabels", [{ id: seeded.label, name: "Men", color: "#336699", members: 2 }]);
    await open("Edit label");
    expect(chosen()).toEqual(["Color, #336699"]);
    read.mockRestore();
  });
});

describe("the system Back", () => {
  const FORMS: [string, () => Promise<unknown>][] = [
    ["Add label", async () => fireEvent.changeText(screen.getByTestId("label-name"), "Tuesday table")],
    ["Edit member without an account", async () => fireEvent.changeText(screen.getByLabelText(/^First name/), "Patrick")],
    ["Edit About", async () => fireEvent.changeText(screen.getByTestId("about-summary"), "New words")],
  ];

  it.each(FORMS)("asks what Cancel asks on %s once something changed, and closes it before that", async (name, change) => {
    await open(name);
    expect(await systemBack()).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    expect(shell.router.back).toHaveBeenCalledTimes(1);

    await change();
    expect(await systemBack()).toBe(true);
    await press("Cancel");
    expect(asked).toHaveBeenCalledTimes(2);
    const [byBack, byCancel] = asked.mock.calls;
    expect(byBack[0]).toBe("Leave without saving?");
    expect(byBack.slice(0, 2)).toEqual(byCancel.slice(0, 2));
    expect(shell.router.back).toHaveBeenCalledTimes(1);
    await act(async () => byBack[2].find((button: { style: string }) => button.style === "destructive").onPress());
    expect(shell.router.back).toHaveBeenCalledTimes(2);
  });

  it("is left to the navigator on Details, which asks as the page is removed", async () => {
    await open("Details");
    expect(backs).toEqual([]);
    expect(shell.preventRemove!.on).toBe(false);
    await fireEvent.changeText(screen.getByTestId("details-description"), "New words");
    expect(shell.preventRemove!.on).toBe(true);
    await act(async () => shell.preventRemove!.ask({ repeat: jest.fn() }));
    expect(asked.mock.calls[0][0]).toBe("Leave without saving?");
  });

  const never = () => new Promise<never>(() => {});
  it.each<[string, keyof Backend, string, () => Promise<unknown>]>([
    ["Add label", "addLabel", "Add", async () => fireEvent.changeText(screen.getByTestId("label-name"), "Table")],
    ["Edit member without an account", "saveMemberWithoutAccount", "Save", async () => fireEvent.changeText(screen.getByLabelText(/^First name/), "Patrick")],
    ["Edit About", "saveAbout", "Save", async () => fireEvent.changeText(screen.getByTestId("about-summary"), "New words")],
    ["Add invite link", "addInviteLink", "Add", async () => {}],
    [
      "Add member without an account",
      "addMemberWithoutAccount",
      "Add",
      async () => {
        await fireEvent.changeText(screen.getByLabelText(/^First name/), "Ann");
        await fireEvent.changeText(screen.getByLabelText(/^Last name/), "Lee");
      },
    ],
    ["Add announcement", "addAnnouncement", "Publish announcement", async () => fireEvent.changeText(screen.getByTestId("announcement-title"), "Snow day")],
    ["Invite to two42", "inviteMember", "Send invite", typeEmail],
    ["Link to account", "requestLink", "Send request", chooseAccount],
  ])("does nothing on %s while it saves", async (name, write, button, fill) => {
    const saving = jest.spyOn(backend as unknown as Record<string, () => Promise<unknown>>, write).mockImplementation(never);
    await open(name);
    await fill();
    await press(button);
    expect(saving).toHaveBeenCalledTimes(1);
    expect(await systemBack()).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    expect(shell.router.back).not.toHaveBeenCalled();
    saving.mockRestore();
  });

  it.each(["Add invite link", "Add member without an account", "Add announcement", "Invite to two42", "Link to account"])("closes %s without a question, as Cancel does", async (name) => {
    await open(name);
    expect(backs).toEqual([]);
  });
});

describe("TalkBack", () => {
  it("reads each notice once, and not as a live region too", async () => {
    await drawn(
      <>
        <SettingsNotice notice={{ ok: true, message: "Group saved." }} />
        <ServingNotice result={{ ok: false, message: "Couldn't reorder teams. Try again." }} />
        <PageNotice notice={{ kind: "success", text: "Announcement deleted." }} />
      </>,
    );
    expect(drawnNow()).not.toContain("accessibilityLiveRegion");
    expect(await spoken()).toEqual(["Group saved.", "Couldn't reorder teams. Try again.", "Announcement deleted."]);
  });

  it("reads that a request was approved", async () => {
    await open("Requests");
    await fireEvent.press(screen.getAllByLabelText(/^Approve /)[0]);
    const words = await spoken();
    expect(words).toHaveLength(1);
    expect(screen.getByText(words[0])).toBeTruthy();
  });

  it.each<[string, keyof Backend, string, () => Promise<unknown>]>([
    ["Add label", "addLabel", "Add", async () => fireEvent.changeText(screen.getByTestId("label-name"), "Table")],
    ["Add invite link", "addInviteLink", "Add", async () => {}],
    ["Edit About", "saveAbout", "Save", async () => fireEvent.changeText(screen.getByTestId("about-summary"), "New words")],
    ["Edit member without an account", "saveMemberWithoutAccount", "Save", async () => fireEvent.changeText(screen.getByLabelText(/^First name/), "Patrick")],
    ["Add announcement", "addAnnouncement", "Publish announcement", async () => fireEvent.changeText(screen.getByTestId("announcement-title"), "Snow day")],
    ["Invite to two42", "inviteMember", "Send invite", typeEmail],
    ["Link to account", "requestLink", "Send request", chooseAccount],
  ])("reads why %s did not save", async (name, write, button, fill) => {
    const saving = jest.spyOn(backend as unknown as Record<string, () => Promise<unknown>>, write);
    if (["saveMemberWithoutAccount", "inviteMember"].includes(write)) saving.mockRejectedValue(new Error("offline"));
    else saving.mockResolvedValue({ ok: false, message: "It was refused." });
    await open(name);
    await fill();
    await press(button);
    const words = await spoken();
    expect(words).toHaveLength(1);
    expect(screen.getByText(words[0])).toBeTruthy();
    saving.mockRestore();
  });

  it("reads the announcement form's first mistake", async () => {
    await open("Add announcement");
    await press("Publish announcement");
    expect(await spoken()).toEqual(["Enter a title."]);
  });

  it("reads that the announcement's time has passed", async () => {
    await open("Add announcement");
    await fireEvent.changeText(screen.getByTestId("announcement-title"), "Snow day");
    await fireEvent.press(screen.getByText("Schedule"));
    await fireEvent.press(screen.getByTestId("announcement-publish-on"));
    await act(async () => mockDialog!.props.onDateSelected?.(new Date("2020-01-05T00:00:00Z")));
    await act(async () => mockDialog!.props.onDateSelected?.(new Date(2020, 0, 5, 9, 0)));
    await press("Schedule announcement");
    expect(await spoken()).toEqual(["Enter a time that hasn't passed yet."]);
  });
});

describe("the announcement's date and time", () => {
  const field = () => screen.getByTestId("announcement-publish-on").props.accessibilityLabel;
  const cancel = () => act(async () => mockDialog!.props.onDismissRequest());

  it("ask for the day and then the time, and Cancel in either keeps the old value", async () => {
    await open("Add announcement");
    await fireEvent.press(screen.getByText("Schedule"));
    const before = field();
    await fireEvent.press(screen.getByTestId("announcement-publish-on"));
    expect(mockDialog!.step).toBe("date");
    await cancel();
    expect(field()).toBe(before);

    await fireEvent.press(screen.getByTestId("announcement-publish-on"));
    await act(async () => mockDialog!.props.onDateSelected?.(new Date("2026-12-20T00:00:00Z")));
    expect(mockDialog!.step).toBe("time");
    await cancel();
    expect(field()).toBe(before);
  });
});

it("marks the choices on the page with a check, not only a color", async () => {
  await open("Details");
  const reminders = screen.getAllByTestId(/^details-reminder-/);
  const checks = (view: Drawn) => view.queryAll((inner) => inner.props.testID === "image" || inner.props.testID === "symbol").length;
  expect(reminders.length).toBeGreaterThan(1);
  for (const row of reminders) expect(checks(row)).toBe(row.props.accessibilityState.selected ? 1 : 0);
  expect(reminders.filter((row) => row.props.accessibilityState.selected)).toHaveLength(1);

  await open("Edit permissions");
  for (const row of screen.getAllByTestId(/^role-/)) expect(checks(row)).toBe(row.props.accessibilityState.selected ? 1 : 0);
});

it.each(["Add member", "Label members", "a leader to add to About"])("gives the search field of %s the dark mode's colors", async (name) => {
  mode.mockReturnValue("dark");
  shell.search = {};
  await open(name);
  const { espresso, muted, clayText } = palette.dark;
  expect(shell.options.headerSearchBarOptions ?? shell.search).toMatchObject({ textColor: espresso, hintTextColor: muted, headerIconColor: clayText });
});

it("keeps the Labels button of Label members above the keyboard", async () => {
  const shown: ((event: object) => void)[] = [];
  const listen = jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, listener: (event: object) => void) => {
    if (name === "keyboardDidShow") shown.push(listener);
    return { remove: () => {} };
  }) as never);
  const measure = jest
    .spyOn(View.prototype as unknown as HostInstance, "measureInWindow")
    .mockImplementation((callback) => callback(0, 80, 360, 560));
  await open("Label members");
  const room = () => {
    let view: Drawn | null = screen.getByTestId("label-members-bar");
    while (view && view.props.collapsable !== false) view = view.parent;
    return view && styleOf(view).paddingBottom;
  };
  await act(async () => shown.forEach((listener) => listener({ endCoordinates: { screenY: 400 } })));
  expect(room()).toBe(80 + 560 - 400);
  listen.mockRestore();
  measure.mockRestore();
});

it("keeps Done on the Labels sheet above the navigation bar", async () => {
  await open("Labels to apply");
  const [scroller] = screen.container.queryAll((view) => view.type === "RCTScrollView");
  expect(StyleSheet.flatten(scroller.props.contentContainerStyle).paddingBottom).toBe(space.lg + 24);
});

describe("the largest text on a small phone", () => {
  beforeEach(() => {
    shell.window = { ...SMALL_PHONE, fontScale: 2 };
  });

  it.each([
    ["Add label", "Add label"],
    ["Edit member", "Edit member"],
    ["Add invite link", "Add invite link"],
    ["Add member without an account", "Add member without an account"],
    ["Edit About", "Edit About"],
    ["Add announcement", "Add announcement"],
    ["Invite to two42", "Invite to two42"],
    ["Link to account", "Link to account"],
  ])("puts the title of %s on the page, clear of the top bar's buttons", async (name, title) => {
    await open(name);
    expect(screen.getByRole("header", { name: title })).toBeTruthy();
    shell.window = SMALL_PHONE;
    await open(name);
    expect(screen.queryByRole("header", { name: title })).toBeNull();
  });

  it("puts Add under a name on Add member", async () => {
    const admin = await backend.memberAdmin(seeded.viewer, seeded.group.groupId);
    const read = answering("memberAdmin", { ...admin, memberships: [] });
    await open("Add member");
    read.mockRestore();
    const [button] = screen.getAllByTestId(/^add-[0-9a-f]{8}-/);
    const row = (view: Drawn): Drawn => (styleOf(view).borderBottomWidth === undefined ? row(view.parent!) : view);
    // The row's own children: the name with the button under it, and nothing beside them.
    expect(row(button).children).toHaveLength(1);
  });

  it("gives the day and the year the whole width", async () => {
    await drawn(<MemberSinceFields parts={{ month: "", day: "", year: "" }} errors={{}} onChange={jest.fn()} testID="since" />);
    expect(styleOf(screen.getByTestId("since-year").parent!.parent!).alignSelf).toBe("stretch");
  });
});
