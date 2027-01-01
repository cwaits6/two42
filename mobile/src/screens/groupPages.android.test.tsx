import { readFileSync } from "fs";
import { join } from "path";

import type { DatePickerDialogProps, TimePickerDialogProps } from "@expo/ui/jetpack-compose";
import { act, fireEvent, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { AccessibilityInfo, Alert, BackHandler, Dimensions, StyleSheet } from "react-native";

import { backend } from "@/services";
import { palette } from "@/theme/palette";
import { radius, space } from "@/theme/tokens";
import { LightPages } from "@/theme/useColors";
import { sheetRequest } from "@/ui/actionSheet.android";

import { drawn, drawnNow } from "./firstRunPages.testkit";
import { shell } from "./groupPages.mocks";
import { answering, failing, groupPage, GROUP_PAGES, opened, signedIn, waiting, type GroupPage } from "./groupPages.testkit";
import { LinkedText } from "./serving/LinkedText";
import { Notice as ServingNotice } from "./serving/Notice";
import { Notice as SupperNotice } from "./supperClub/Notice";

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
jest.mock("./serving/LinkedText", () => jest.requireActual("./serving/LinkedText.android"));
jest.mock("expo-router", () => jest.requireActual("./groupPages.mocks").router);
jest.mock("expo-notifications", () => ({}));
jest.mock("@/services", () => jest.requireActual("./groupPages.mocks").fixtureServices());
jest.mock("@/member/MemberContext", () => {
  const { shell: held } = jest.requireActual("./groupPages.mocks");
  return { useMember: () => held.member, useViewer: () => held.member.viewer };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => jest.requireActual("./groupPages.mocks").shell.window,
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 30, bottom: 24, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 360, height: 640 }),
}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "key-1", getRandomValues: (a: Uint32Array) => a.fill(7) }));
jest.mock("expo-image", () => ({ Image: jest.requireActual("./groupPages.mocks").nativeView("image") }));
jest.mock("expo-symbols", () => ({ SymbolView: jest.requireActual("./groupPages.mocks").nativeView("symbol") }));
jest.mock("@expo/ui/jetpack-compose", () => ({
  Host: jest.requireActual("./groupPages.mocks").nativeView("dialog"),
  DatePickerDialog: (props: Dialog) => {
    mockDialog = { step: "date", props };
    return null;
  },
  TimePickerDialog: (props: Dialog) => {
    mockDialog = { step: "time", props };
    return null;
  },
}));

const PIXEL_8 = { width: 412, height: 915, scale: 2.625, fontScale: 1 };
const SMALL_PHONE = { width: 360, height: 640, scale: 2, fontScale: 1 };
const mode = jest.spyOn(ReactNative, "useColorScheme");
let said: jest.SpyInstance;
let asked: jest.SpyInstance;
let backs: (() => boolean | null | undefined)[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  shell.window = SMALL_PHONE;
  mode.mockReturnValue("light");
  mockDialog = null;
  backs = [];
  said = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  asked = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(Dimensions, "get").mockImplementation(() => shell.window);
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
const open = async (name: string) => drawn(await opened(groupPage(name)));
const press = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
const inBar = (label: string) => screen.getAllByTestId("toolbar-button").find((button) => button.props.accessibilityLabel === label)!;
const wrote = (write: string) => jest.spyOn(backend as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>, write);
const never = () => new Promise<never>(() => {});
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
const sheet = () => sheetRequest.get()!.options;
const choose = async (label: string) => {
  const request = sheetRequest.get()!;
  await act(async () => request.answer(request.options.options.indexOf(label)));
};

/** A page in each of its states, one after the other. */
async function eachState(page: GroupPage, check: (state: string) => void) {
  await drawn(await opened(page));
  check("ready");
  if (!page.read) return;
  const states: [string, () => jest.SpyInstance][] = [
    ["loading", () => waiting(page.read!)],
    ["failed", () => failing(page.read!)],
  ];
  if (page.empty !== undefined) states.push(["empty", () => answering(page.read!, page.empty)]);
  for (const [state, answer] of states) {
    const element = await opened(page);
    const read = answer();
    await drawn(element);
    check(state);
    read.mockRestore();
  }
}

const onlyIn = (scheme: "light" | "dark") => {
  const other = new Set(Object.values(palette[scheme === "light" ? "dark" : "light"]));
  return Object.values(palette[scheme]).filter((color) => !other.has(color));
};

const PAGES = GROUP_PAGES.filter(([, page]) => !page.part);
const PARTS = GROUP_PAGES.filter(([, page]) => page.part);

describe.each(PAGES)("the Android %s page", (_name, page) => {
  it("draws in dark with none of the light colors, in every state", async () => {
    mode.mockReturnValue("dark");
    await eachState(page, (state) => {
      const lines = drawnNow();
      const light = onlyIn("light").filter((color) => lines.includes(color));
      expect(light.map((color) => [state, color])).toEqual([]);
      expect(lines).toContain(palette.dark.paper);
    });
  });
});

describe.each(PARTS)("the Android %s, on a page that is still light", (_name, page) => {
  it("stays light in dark mode", async () => {
    mode.mockReturnValue("dark");
    const lines = await drawn(<LightPages>{await opened(page)}</LightPages>);
    expect(onlyIn("dark").filter((color) => lines.includes(color))).toEqual([]);
  });

  it("is ready for a page that follows the mode", async () => {
    mode.mockReturnValue("dark");
    const lines = await drawn(await opened(page));
    expect(onlyIn("light").filter((color) => lines.includes(color))).toEqual([]);
  });
});

const CONTROLS = ["button", "link", "tab", "radio", "checkbox", "switch"];

it.each(GROUP_PAGES)("has only targets at least 48 dp each way on the Android %s", async (_name, page) => {
  await drawn(await opened(page));
  const targets = screen.container.queryAll(
    (view) => (CONTROLS.includes(view.props.accessibilityRole) || view.type === "TextInput" || /switch/i.test(view.type)) && view.props.testID !== "toolbar-button",
  );
  const small = targets.filter((view) => {
    const { minHeight = 0, height = 0, minWidth = 0, width = 0, flexDirection, borderRadius, padding, alignSelf } = styleOf(view);
    // A box, a row and a tab with words are as wide as their card or their words and padding.
    const card = borderRadius === radius.lg && padding === space.lg;
    const wide = card || view.type === "TextInput" || flexDirection === "row" || ["tab", "checkbox"].includes(view.props.accessibilityRole);
    // A card is its padding and at least a line, and a box that stretches is as high as the one around it.
    const room = card ? 2 * space.lg + 20 : alignSelf === "stretch" ? Number(styleOf(view.parent!).minHeight) : 0;
    return !(Math.max(Number(minHeight), Number(height), room) >= 48 && (wide || Math.max(Number(minWidth), Number(width)) >= 48));
  });
  expect(small.map((view) => [view.props.accessibilityLabel ?? view.props.testID ?? view.type, JSON.stringify(styleOf(view))])).toEqual([]);
});

/** What the iPhone's snapshots hold, by the name of the page and its state. */
const iphone: Record<string, string> = {};
new Function("exports", readFileSync(join(__dirname, "__snapshots__/groupPages.iphone.test.tsx.snap"), "utf8"))(iphone);

/** The name and the state of each control a page draws, as TalkBack or VoiceOver reads them. */
function controls(outline: string): string[] {
  const lines = outline.split("\n");
  const depth = (line: string) => line.length - line.trimStart().length;
  return lines.flatMap((line, at) => {
    const props = /^\s*\S+ (\{.*\})$/.exec(line)?.[1];
    if (!props) return [];
    const { accessibilityRole, accessibilityLabel, accessibilityState = {} } = JSON.parse(props);
    if (!CONTROLS.includes(accessibilityRole)) return [];
    const after = lines.slice(at + 1);
    const end = after.findIndex((next) => depth(next) <= depth(line));
    const words = (end < 0 ? after : after.slice(0, end)).filter((inner) => inner.trimStart().startsWith('"')).map((inner) => JSON.parse(inner.trim()));
    const { selected, checked, disabled } = accessibilityState;
    return [[accessibilityRole, accessibilityLabel ?? words.join(""), selected && "selected", checked && "checked", disabled && "disabled"].filter(Boolean).join(" ")];
  });
}

const COLORS = ["Clay", "Marigold", "Blue", "Green", "Purple", "Berry", "Teal", "Slate"];
/** What each page holds only here: a date's button, and the colors that the iPhone's own picker offers. Lessons' Add opens its two choices. */
const ONLY_HERE: Record<string, string[]> = {
  "Add team": COLORS.map((color) => (color === "Clay" ? "radio Clay selected" : `radio ${color}`)),
  "Edit team": COLORS.map((color) => `radio ${color}`),
  "Move supper": ["button New date and time, Tue, Dec 22, 2026, 6:00 PM"],
  "Add rotation": ["button Start time *, 6:00 PM"],
  "Edit rotation": ["button Start date *, Sun, Jan 10, 2027", "button End date *, Sun, Feb 7, 2027", "button Start time *, 6:30 PM", "button Sign-ups close *, Sun, Dec 27, 2026"],
  "Add date": ["button New date, Sun, Jan 10, 2027, 6:30 PM"],
  "Edit lesson": ["button Date, Tue, May 12, 2026"],
  Lessons: ["button Add"],
};
const ONLY_ON_IPHONE: Record<string, string[]> = { Lessons: ["button Add lesson", "button Add series"] };

it.each(GROUP_PAGES)("offers on the Android %s what the iPhone offers, in the same words", async (name, page) => {
  const ours = controls(await drawn(await opened(page))).sort();
  // The snapshot is the outline in quotes, with a line before and after.
  const theirs = controls(iphone[`the iPhone's ${name} is drawn as before: ready 1`].slice(2, -2)).sort();
  expect(ours.filter((control) => !ONLY_HERE[name]?.includes(control))).toEqual(theirs.filter((control) => !ONLY_ON_IPHONE[name]?.includes(control)));
  expect(ours).toEqual(expect.arrayContaining(ONLY_HERE[name] ?? []));
});

describe("a row's actions", () => {
  const menus = async (name: string) => {
    await open(name);
    const shown: [string, string[]][] = [];
    for (const button of screen.getAllByLabelText(/^Actions for /)) {
      await fireEvent.press(button);
      const { options, destructiveButtonIndex } = sheet();
      const red = [destructiveButtonIndex ?? []].flat().map((at) => options[at]);
      expect(options.filter((label) => /^(Remove from|Remove party|Delete)/.test(label))).toEqual(red);
      shown.push([button.props.accessibilityLabel.replace("Actions for ", ""), options]);
      await act(async () => sheetRequest.get()!.answer());
    }
    return Object.fromEntries(shown);
  };

  it("are all behind a visible button, whole, wherever the page has them", async () => {
    const roster = ["Remove from team", "Cancel"];
    expect(await menus("a team as its lead")).toEqual({ "Chloe Mockingham": roster, "Henry Mockingham": roster, "Noah Sampleton": roster });
    const member = ["Make team lead", "Remove from team", "Cancel"];
    expect(await menus("Team members")).toEqual({
      "Ava Sampleton": ["Remove as team lead", "Remove from team", "Cancel"],
      "Chloe Mockingham": member,
      "Henry Mockingham": member,
      "Noah Sampleton": member,
    });
    const date = ["Move date", "Delete date", "Cancel"];
    expect(Object.values(await menus("Rotation taking sign-ups")).slice(0, 2)).toEqual([date, date]);
    const party = ["Remove party", "Cancel"];
    expect(await menus("Rotation")).toMatchObject({ "Tuesday, January 19, 2027 at 6:00 PM": date, "Ethan Placeholder": party });
    expect(Object.values(await menus("Tables"))).toEqual(Array(2).fill(["Move supper", "Change length", "What guests bring", "Cancel"]));
    const series = ["Add lesson", "Edit", "Cancel"];
    expect(await menus("Series")).toEqual({ "The Sermon on the Mount": series, "Psalms for the Road": series });
  });

  it("do nothing when the menu is closed", async () => {
    await open("Rotation");
    await fireEvent.press(screen.getAllByLabelText(/^Actions for /)[0]);
    await act(async () => sheetRequest.get()!.answer());
    expect(sheetRequest.get()).toBeNull();
    expect([asked.mock.calls, shell.router.push.mock.calls]).toEqual([[], []]);
  });

  it("open both choices of Add on Lessons", async () => {
    await open("Lessons");
    await press("Add");
    expect(sheet().options).toEqual(["Add lesson", "Add series", "Cancel"]);
    await choose("Add lesson");
    expect(shell.router.push).toHaveBeenCalledTimes(1);
  });
});

describe("the choice in force", () => {
  const marked = () => sheet().options[sheet().selectedIndex!];

  it("is marked on Reminder time, and moves with a new choice", async () => {
    await open("Team settings");
    await fireEvent.press(screen.getByTestId("team-settings-hour"));
    expect(sheet().options).toHaveLength(17);
    expect(marked()).toBe("9:00 AM");
    await choose("6:00 PM");
    await fireEvent.press(screen.getByTestId("team-settings-hour"));
    expect(marked()).toBe("6:00 PM");
  });

  it("is marked on a rotation's day and a table's host, and on no list of actions", async () => {
    await open("Edit rotation");
    await press("Day, Sunday");
    expect(marked()).toBe("Sunday");
    await choose("Cancel");
    await open("Tables");
    await press(/^Host on Tuesday, December 22/);
    expect(marked()).toBe("Henry Mockingham and Chloe Mockingham");
    await choose("Cancel");
    await fireEvent.press(screen.getAllByLabelText(/^Actions for /)[0]);
    expect(sheet()).not.toHaveProperty("selectedIndex");
  });

  it("is marked on the stand-in of a table with one host, once there is one", async () => {
    const element = await opened(groupPage("Tables"));
    const read = JSON.parse(JSON.stringify(await backend.supperTables(signedIn.viewer, signedIn.group, shell.params.rotationId)));
    read.rotation.format = "same_table_one_host";
    read.data.suppers[1].host_unavailable = true;
    const held = answering("supperTables", read);
    const save = wrote("supperDraftSave").mockResolvedValue({ ok: true });
    await drawn(element);
    await press(/^Host on Tuesday, December 22/);
    expect(marked()).toBeUndefined();
    const [standIn] = sheet().options;
    await choose(standIn);
    await press(/^Host on Tuesday, December 22/);
    expect(marked()).toBe(standIn);
    for (const spy of [held, save]) spy.mockRestore();
  });
});

describe("the system Back", () => {
  const type = (id: string, words: string) => async () => fireEvent.changeText(screen.getByTestId(id), words);

  it.each<[string, () => Promise<unknown>, string]>([
    ["Team settings", async () => fireEvent(screen.getByTestId("team-settings-enabled"), "valueChange", false), "Leave without saving?"],
    ["Edit team", type("team-name", "Door team"), "Leave without saving?"],
    ["Add link", type("team-item-title", "Notes"), "Leave without saving?"],
    ["Ask the team", type("email-team-note", "Please help"), "Leave without sending?"],
  ])("asks what Cancel asks on %s once something changed, and closes it before that", async (name, change, question) => {
    await open(name);
    expect(await systemBack()).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    expect(shell.router.back).toHaveBeenCalledTimes(1);

    await change();
    expect(await systemBack()).toBe(true);
    await fireEvent.press(inBar("Cancel"));
    expect(asked).toHaveBeenCalledTimes(2);
    const [byBack, byCancel] = asked.mock.calls;
    expect(byBack[0]).toBe(question);
    expect(byBack.slice(0, 2)).toEqual(byCancel.slice(0, 2));
    expect(byBack[2].map((button: { text: string }) => button.text)).toEqual(byCancel[2].map((button: { text: string }) => button.text));
    // Android ignores Back on a question without this.
    expect([byBack[3], byCancel[3]]).toEqual([{ cancelable: true }, { cancelable: true }]);
    expect(shell.router.back).toHaveBeenCalledTimes(1);
    await act(async () => byBack[2].find((button: { style: string }) => button.style === "destructive").onPress());
    expect(shell.router.back).toHaveBeenCalledTimes(2);
  });

  it.each<[string, string, string, () => Promise<unknown>]>([
    ["Team settings", "servingSaveSettings", "Save", async () => {}],
    ["Edit team", "servingSaveTeam", "Save", type("team-name", "Door team")],
    ["Team About form", "teamSaveAbout", "Save", type("team-about-text", "Greets people")],
    ["Ask the team", "servingEmailTeam", "Send to 4 members", async () => {}],
    ["Edit lesson", "saveLesson", "Save lesson", async () => {}],
    ["Edit series", "saveSeries", "Save series", async () => {}],
    ["Edit fund as its recipient", "saveFund", "Save changes", async () => {}],
    ["Request a group", "requestGroup", "Send request", type("group-name", "Tuesday table")],
  ])("does nothing on %s while it saves", async (name, write, button, fill) => {
    const saving = wrote(write).mockImplementation(never);
    await open(name);
    await fill();
    await fireEvent.press(inBar(button));
    expect(saving).toHaveBeenCalledTimes(1);
    expect(await systemBack()).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    expect(shell.router.back).not.toHaveBeenCalled();
    saving.mockRestore();
  });

  it("closes only the request's own page when it posts after Back closed that page", async () => {
    let answer = (_result: { ok: true }) => {};
    const post = wrote("addPrayerRequest").mockImplementation(() => new Promise((done) => (answer = done)));
    for (const closed of [false, true]) {
      shell.router.back.mockClear();
      await open("Add request");
      await fireEvent.changeText(screen.getByLabelText("Request"), "Please pray for us");
      await fireEvent.press(screen.getByTestId("prayer-post"));
      if (closed) await screen.unmount();
      await act(async () => answer({ ok: true }));
      expect(shell.router.back).toHaveBeenCalledTimes(closed ? 0 : 1);
    }
    post.mockRestore();
  });

  it.each([
    "Add request", "Add lesson", "Edit lesson", "Add series", "Edit series", "Add fund", "Edit fund as its recipient", "Request a group", "Supper club sign-up",
    "Supper club waitlist", "What guests bring", "Move supper", "Change length", "Add rotation", "Add date", "Sign someone up", "Hosting details",
    "Sign up sheet", "Change sheet", "Switch group", "a person to receive a fund", "Add person",
  ])("closes %s without a question, as Cancel does", async (name) => {
    await open(name);
    expect(backs).toEqual([]);
  });
});

describe("a question", () => {
  type Buttons = { text: string; style?: string; onPress?: () => void }[];
  const own = groupPage("Supper club as a member");
  const resetLink = async () => {
    // The demo data keeps a link once it is made.
    if (screen.queryByLabelText("Get calendar link")) await press("Get calendar link");
    await press("Reset link");
  };
  const QUESTIONS: [name: string, page: GroupPage, ask: () => Promise<unknown>, title: string, message: string | undefined, buttons: string[]][] = [
    ["a request", groupPage("Request"), async () => press("Delete request"), "Delete this request?", "It’s gone for good, for you and for everyone in the group.", ["Cancel", "Delete request"]],
    ["someone's date", groupPage("a team as its lead"), async () => fireEvent.press(screen.getAllByLabelText(/^Remove .* from /)[0]), "Remove Chloe Mockingham from Sun, Jan 3, 2027?", undefined, ["Keep serving", "Remove from date"]],
    ["a person on a team", groupPage("a team as its lead"), async () => (await press("Actions for Noah Sampleton"), choose("Remove from team")), "Remove Noah Sampleton from Serving Team?", "They stay in Group A.", ["Cancel", "Remove from team"]],
    ["a team's file", groupPage("a team with requests"), async () => (await press("More actions for Welcome slides"), choose("Delete")), "Delete Welcome slides?", undefined, ["Cancel", "Delete"]],
    ["one's own date", groupPage("Change sheet"), async () => press("Cancel this date"), "Cancel your serving for Sun, Dec 27?", "That date will open back up for someone else.", ["Keep serving", "Cancel serving"]],
    ["a team", groupPage("Edit team"), async () => press("Delete team"), "Delete Serving Team?", "4 members will be taken off this team.", ["Cancel", "Delete team"]],
    ["hosting", own, async () => press("Can't host this supper"), "Can't host this supper?", "The leader is told and finds another host, moves the supper or moves the guests. Your table hears once it's sorted.", ["Cancel", "Can't host"]],
    ["withdrawing", own, async () => press("Withdraw from this rotation"), "Withdraw from this rotation?", "Your seats at suppers still to come are freed. Suppers that have happened keep you.", ["Cancel", "Withdraw from this rotation"]],
    ["the calendar link", own, resetLink, "Reset your calendar link?", "Your old link stops working, and calendars using it lose your suppers. You'll get a new link to add.", ["Cancel", "Reset link"]],
    ["a rotation", groupPage("Rotation"), async () => press("End rotation"), "End this rotation?", "Members keep seeing their tables. Replies and moves stop, and nobody is told about suppers any more. An email already on its way when you end the rotation can still arrive. This can't be undone.", ["Cancel", "End rotation"]],
    ["a rotation's date", groupPage("Rotation taking sign-ups"), async () => (await fireEvent.press(screen.getAllByLabelText(/^Actions for /)[0]), choose("Delete date")), "Delete this date?", "It comes off the rotation's dates.", ["Cancel", "Delete date"]],
    ["the tables", groupPage("Tables"), async () => press("Shuffle again"), "Shuffle published tables again?", "This replaces the draft with new tables. Nothing changes for members until you publish.", ["Cancel", "Shuffle again"]],
    ["a lesson", { ...groupPage("Edit lesson"), as: "zoe" }, async () => press("Delete lesson"), "Delete Where to Begin?", "Its recording link and lesson summary go with it. This can't be undone.", ["Cancel", "Delete lesson"]],
    ["a series", groupPage("Edit series"), async () => press("Delete series"), "Delete The Sermon on the Mount?", "Its lessons stay, but no longer belong to a series.", ["Cancel", "Delete series"]],
    ["a fund to confirm", groupPage("Review fund"), async () => press("Confirm fund"), "Confirm Retreat Scholarships?", "Goes to Henry Mockingham\n\nPayment methods\nPayPal: sampleretreat\n\nMembers can give to it on the Give page again.", ["Cancel", "Confirm fund"]],
    ["a fund", groupPage("Edit fund as its recipient"), async () => press("Delete fund"), "Delete Class Coffee Fund?", "The fund and its payment methods are removed. This can't be undone.", ["Cancel", "Delete fund"]],
  ];

  it.each(QUESTIONS)("about %s keeps its words, and Back closes it as its first button does", async (_name, page, ask, title, message, labels) => {
    shell.window = PIXEL_8;
    await drawn(await opened(page));
    await ask();
    expect(asked).toHaveBeenCalledTimes(1);
    const [words, detail, buttons, options] = asked.mock.calls[0] as [string, string | undefined, Buttons, object];
    expect([words, detail, buttons.map((button) => button.text)]).toEqual([title, message, labels]);
    // Android leaves Back and a tap outside without an answer unless a question says it can be dismissed.
    expect(options).toEqual({ cancelable: true });
    expect(buttons[0]).toEqual({ text: labels[0], style: "cancel" });
  });

  it.each(QUESTIONS)("about %s is whole at the largest text, where a title is cut after two lines", async (_name, page, ask, title, message) => {
    shell.window = { ...SMALL_PHONE, fontScale: 2 };
    await drawn(await opened(page));
    await ask();
    const [words, detail] = asked.mock.calls[0] as [string, string | undefined];
    // A line there takes about 11 letters.
    expect(words.length).toBeLessThanOrEqual(22);
    if (words !== title) expect(detail).toBe(message ? `${title}\n\n${message}` : title);
  });
});

it("lets Back close the message after I'm praying did not save", async () => {
  const save = wrote("setPraying").mockResolvedValue({ ok: false, message: "It was refused." });
  await open("Prayer");
  await fireEvent.press(screen.getAllByText("I’m praying")[0]);
  expect(asked.mock.calls).toEqual([["Not saved", "It was refused.", undefined, { cancelable: true }]]);
  save.mockRestore();
});

it("opens a comment's menu from its button, and asks before a comment is deleted", async () => {
  const page = groupPage("Request");
  const element = await opened(page);
  const board = await backend.prayerBoard(signedIn.viewer, signedIn.group.groupId);
  const [request] = board.requests;
  const comment = { id: "c1", request_id: request.id, body: "Praying.", created_at: "2026-12-16T12:00:00Z", mine: false, can_delete: true, first_name: "Ava", last_name: "Sampleton" };
  const read = answering("prayerBoard", { ...board, comments: { ...board.comments, [request.id]: [comment] } });
  const remove = wrote("deletePrayerComment");
  await drawn(element);
  await press("More actions");
  expect(sheet().options).toEqual(["Report comment", "Cancel"]);
  await choose("Cancel");
  await press("Delete comment");
  expect(asked.mock.calls[0].slice(0, 2)).toEqual(["Delete this comment?", "It’s gone for good, for you and for everyone who could see it."]);
  expect(asked.mock.calls[0][3]).toEqual({ cancelable: true });
  expect([shell.router.push.mock.calls, remove.mock.calls]).toEqual([[], []]);
  for (const spy of [read, remove]) spy.mockRestore();
});

describe("a date", () => {
  const cancel = () => act(async () => mockDialog!.props.onDismissRequest());
  const pickDay = (day: string) => act(async () => mockDialog!.props.onDateSelected?.(new Date(`${day}T00:00:00Z`)));
  /** A time as the clock dialog answers it: on this phone's own clock. */
  const pickTime = (hour: number, minute: number) => act(async () => mockDialog!.props.onDateSelected?.(new Date(2000, 0, 15, hour, minute)));
  const shown = (id: string) => screen.getByTestId(id).props.accessibilityLabel;
  const tap = (id: string) => fireEvent.press(screen.getByTestId(id));

  it.each([
    ["Move supper", "supper-move-picker", "supperMove", "Save date"],
    ["Add date", "rotation-date-picker", "supperDateAdd", "Add date"],
  ])("on %s is asked for as a day and a time, in the church's zone", async (name, id, write, button) => {
    const save = wrote(write).mockResolvedValue({ ok: false, message: "It was refused." });
    const element = await opened(groupPage(name));
    // Not the zone of the phone that runs this.
    signedIn.viewer.timeZone = "Asia/Tokyo";
    await drawn(element);
    await tap(id);
    expect(mockDialog!.step).toBe("date");
    await pickDay("2027-01-12");
    expect(mockDialog!.step).toBe("time");
    await pickTime(18, 30);
    expect(shown(id)).toMatch(/Tue, Jan 12, 2027, 6:30.PM$/);
    await fireEvent.press(inBar(button));
    // Half past six in the evening in Tokyo, whichever phone picked it.
    expect(save.mock.calls[0].at(-1)).toBe("2027-01-12T09:30:00.000Z");
    save.mockRestore();
  });

  it.each([
    ["Move supper", "supper-move-picker"],
    ["Add date", "rotation-date-picker"],
  ])("on %s keeps its value when either step is cancelled", async (name, id) => {
    await open(name);
    const before = shown(id);
    await tap(id);
    await cancel();
    expect(shown(id)).toBe(before);
    await tap(id);
    await pickDay("2027-01-12");
    expect(mockDialog!.step).toBe("time");
    await cancel();
    expect(shown(id)).toBe(before);
  });

  it("is saved as the day chosen on the team, lesson, fund and rotation forms, and Cancel keeps the old one", async () => {
    const FORMS: [string, () => Promise<unknown>, string, string, string, string][] = [
      [
        "Team settings",
        async () => {
          await fireEvent.press(screen.getByText("Set dates"));
          await tap("team-settings-from");
          await pickDay("2027-01-03");
        },
        "team-settings-to", "servingSaveSettings",
        "Save",
        "2027-01-10",
      ],
      ["Edit lesson", async () => {}, "lesson-date", "saveLesson", "Save lesson", "2027-01-10"],
      ["Edit fund as its recipient", async () => fireEvent(screen.getByTestId("fund-retire-on"), "valueChange", true), "fund-retire-date", "saveFund", "Save changes", "2027-01-10"],
      ["Edit rotation", async () => {}, "rotation-closes", "supperRotationSave", "Save", "2027-01-05"],
    ];
    for (const [name, prepare, id, write, button, day] of FORMS) {
      const save = wrote(write).mockResolvedValue({ ok: false, message: "It was refused." });
      await open(name);
      await prepare();
      const before = shown(id);
      await tap(id);
      await cancel();
      expect([name, shown(id)]).toEqual([name, before]);
      await tap(id);
      await pickDay(day);
      expect([name, shown(id)]).not.toEqual([name, before]);
      await fireEvent.press(inBar(button));
      expect([name, JSON.stringify(save.mock.calls[0])]).toEqual([name, expect.stringContaining(`"${day}"`)]);
      save.mockRestore();
    }
  });
});

describe("a host with no permission", () => {
  const buttons = () => controls(drawnNow()).filter((control) => /Move supper|Change length|What guests bring/.test(control));

  it("opens Move supper, Change length and What guests bring", async () => {
    await open("Supper club as a member");
    expect(signedIn.group).toMatchObject({ isLeader: false, permissions: [] });
    expect(buttons()).toEqual(["button Move supper", "button Change length", "button What guests bring"]);
    for (const label of ["Move supper", "Change length", "What guests bring"]) await press(label);
    expect(shell.router.push).toHaveBeenCalledTimes(3);
    await open("What guests bring");
    expect(inBar("Save list")).toBeTruthy();
  });

  it("has no What guests bring where the rotation keeps no such list", async () => {
    const element = await opened(groupPage("Supper club as a member"));
    const read = await backend.supperClub(signedIn.viewer, signedIn.group);
    const held = answering("supperClub", JSON.parse(JSON.stringify(read).replaceAll('"bring_list_enabled":true', '"bring_list_enabled":false')));
    await drawn(element);
    held.mockRestore();
    expect(buttons()).toEqual(["button Move supper", "button Change length"]);
  });
});

it("says where teams are added when the group has none", async () => {
  const element = await opened(groupPage("Serving"));
  const read = answering("servingTeams", groupPage("Serving").empty);
  await drawn(element);
  read.mockRestore();
  expect(screen.getByText("Go to Teams")).toBeTruthy();
});

describe("TalkBack", () => {
  const type = (id: string, words: string) => async () => fireEvent.changeText(screen.getByTestId(id), words);
  const refused = { ok: false, message: "It was refused." };

  it.each<[string, string, string, () => Promise<unknown>]>([
    ["Team settings", "servingSaveSettings", "Save", async () => {}],
    ["Edit team", "servingSaveTeam", "Save", type("team-name", "Door team")],
    ["Team About form", "teamSaveAbout", "Save", type("team-about-text", "Greets people")],
    ["Ask the team", "servingEmailTeam", "Send to 4 members", async () => {}],
    ["Edit lesson", "saveLesson", "Save lesson", async () => {}],
    ["Edit series", "saveSeries", "Save series", async () => {}],
    ["Edit fund as its recipient", "saveFund", "Save changes", async () => {}],
    ["Request a group", "requestGroup", "Send request", type("group-name", "Tuesday table")],
    ["Move supper", "supperMove", "Save date", async () => {}],
    ["Change length", "supperLength", "Save length", async () => {}],
    ["Edit rotation", "supperRotationSave", "Save", async () => {}],
    ["Add date", "supperDateAdd", "Add date", async () => {}],
    ["Supper club sign-up", "supperSignUp", "Sign up", async () => {}],
    ["Supper club waitlist", "supperJoinWaitlist", "Join", async () => {}],
  ])("reads once why %s did not save", async (name, write, button, fill) => {
    const saving = wrote(write).mockResolvedValue(refused);
    await open(name);
    await fill();
    await fireEvent.press(inBar(button));
    const words = await spoken();
    expect(words).toHaveLength(1);
    expect(screen.getByText(words[0])).toBeTruthy();
    expect(drawnNow()).not.toContain("accessibilityLiveRegion");
    saving.mockRestore();
  });

  it("reads once why a series added inside the lesson form did not save", async () => {
    const saving = wrote("addSeries").mockResolvedValue(refused);
    await open("Add lesson");
    await fireEvent.press(screen.getByTestId("lesson-open-add-series"));
    await type("lesson-new-series-name", "Ruth")();
    await fireEvent.press(screen.getByTestId("lesson-new-series-add"));
    expect(await spoken()).toEqual(["It was refused."]);
    saving.mockRestore();
  });

  it.each([
    ["Serving", () => <ServingNotice result={{ ok: true, message: "You're signed up." }} />],
    ["Supper club", () => <SupperNotice notice={{ kind: "success", text: "You're signed up." }} />],
  ])("reads the result notice on %s once", async (_name, notice) => {
    await drawn(notice());
    expect(await spoken()).toEqual(["You're signed up."]);
    expect(drawnNow()).not.toContain("accessibilityLiveRegion");
  });

  it("reads what joining a group came to", async () => {
    const join = wrote("joinGroup").mockResolvedValue(refused);
    await open("Find a group");
    await press("Join, Group D");
    expect(await spoken()).toEqual(["It was refused."]);
    expect(drawnNow()).not.toContain("accessibilityLiveRegion");
    join.mockRestore();
  });

  it("reads a file's new place once it has moved, and no place when it has not", async () => {
    await open("a team with requests");
    await press("More actions for Welcome slides");
    expect(sheet().options).toEqual(["Edit title", "Move down", "Delete", "Cancel"]);
    await choose("Move down");
    expect(await spoken()).toEqual(["Welcome slides, 2 of 2"]);
    said.mockClear();
    const order = wrote("teamReorderItems").mockResolvedValue(refused);
    await press("More actions for Welcome slides");
    await choose("Move up");
    expect((await spoken()).filter((words) => / of 2$/.test(words))).toEqual([]);
    order.mockRestore();
    await press("More actions for Welcome slides");
    await choose("Move up");
  });
});

it.each(["Prayer", "Add person", "a person to receive a fund"])("gives the search field of %s the dark mode's colors", async (name) => {
  mode.mockReturnValue("dark");
  shell.search = {};
  await open(name);
  const { espresso, muted, clayText } = palette.dark;
  expect(shell.options.headerSearchBarOptions ?? shell.search).toMatchObject({ textColor: espresso, hintTextColor: muted, headerIconColor: clayText });
});

it.each(["Request", "a series", "Rotation"])("gives the top bar menu of %s the dark mode's colors", async (name) => {
  mode.mockReturnValue("dark");
  await open(name);
  const { espresso, paper } = palette.dark;
  expect(screen.getByTestId("toolbar-right").props).toMatchObject({ tintColor: espresso, backgroundColor: paper });
});

it("rings the chosen color of a team in the dark mode's color", async () => {
  mode.mockReturnValue("dark");
  await open("Add team");
  const ringed = screen.getByLabelText("Clay").queryAll((view) => styleOf(view).borderWidth === 3);
  expect(ringed.map((view) => styleOf(view).borderColor)).toEqual([palette.dark.espresso]);
});

it.each(["Sign up sheet", "Change sheet", "Switch group"])("keeps the end of %s above the navigation bar", async (name) => {
  await open(name);
  const [scroller] = screen.container.queryAll((view) => view.type === "RCTScrollView");
  expect(StyleSheet.flatten(scroller.props.contentContainerStyle).paddingBottom).toBe(space.lg + 24);
});

it("gives each web address in a team's About a line of its own, with what closes its sentence", async () => {
  const onOpen = jest.fn();
  await drawn(<LinkedText text="See www.example.org/a (or https://example.org/b). Then come." onOpen={onOpen} />);
  const links = screen.getAllByRole("link");
  expect(links.map((link) => link.props.accessibilityLabel)).toEqual(["www.example.org/a", "https://example.org/b"]);
  expect(controls(drawnNow())).toEqual(["link www.example.org/a", "link https://example.org/b"]);
  const words = drawnNow().split("\n").filter((line) => /^\s*"/.test(line)).map((line) => JSON.parse(line.trim()));
  expect(words).toEqual(["See", "www.example.org/a", "(or", "https://example.org/b", ").", "Then come."]);
  await fireEvent.press(links[0]);
  expect(onOpen).toHaveBeenCalledWith({ text: "www.example.org/a", href: "https://www.example.org/a" });
});

describe("the largest text on a small phone", () => {
  beforeEach(() => {
    shell.window = { ...SMALL_PHONE, fontScale: 2 };
  });

  it.each([
    "Team settings", "Ask the team", "Add link", "Add PDF", "Edit title", "Add team", "Edit team", "Team About form", "Add lesson", "Edit lesson",
    "Add series", "Edit series", "Add fund", "Edit fund as its recipient", "Request a group", "Add a group", "Supper club sign-up", "Supper club waitlist",
    "What guests bring", "Move supper", "Change length", "Add rotation", "Edit rotation", "Add date", "Sign someone up", "Hosting details",
    "a person to receive a fund",
  ])("puts the title of %s on the page, clear of the top bar's buttons", async (name) => {
    await open(name);
    const title = shell.options.title as string;
    expect(title).toBeTruthy();
    expect(screen.getAllByRole("header", { name: title })).toHaveLength(1);
    shell.window = SMALL_PHONE;
    await open(name);
    expect(screen.queryByRole("header", { name: title })).toBeNull();
  });

  it("puts Seat at under the names of a party that waits", async () => {
    await open("Tables");
    const under = screen.getByLabelText("Seat at").parent!;
    expect(under.queryAll((view) => view.type === "Text").length).toBeGreaterThan(1);
  });
});

describe("just under the large text sizes on a small phone", () => {
  beforeEach(() => {
    shell.window = { ...SMALL_PHONE, fontScale: 1.3 };
  });
  /** The nearest line around a view that holds more than it. */
  const line = (view: Drawn): Drawn => (styleOf(view.parent!).flexWrap ? view.parent! : line(view.parent!));

  it.each<[string, RegExp]>([
    ["a team as its lead", /^Sign up for|^Remove .* from /],
    ["Find a group", /^Join, /],
    ["Edit rotation", /^Sign-ups close/],
    ["Rotation taking sign-ups", /^Add date/],
    ["a lesson", /^View series/],
  ])("lets the button of %s go under the words beside it", async (name, label) => {
    await open(name);
    expect(styleOf(line(screen.getAllByLabelText(label)[0])).flexDirection).toBe("row");
  });
});
