import { readFileSync } from "fs";
import { join } from "path";

import type { DatePickerDialogProps, TimePickerDialogProps } from "@expo/ui/jetpack-compose";
import { act, fireEvent, renderHook, screen } from "@testing-library/react-native";
import { Settings } from "luxon";
import * as ReactNative from "react-native";
import { AccessibilityInfo, Alert, BackHandler, Dimensions, Keyboard, Linking, Share, StyleSheet, View, type HostInstance } from "react-native";

import { backend } from "@/services";
import { ANSWER_REQUIRED } from "@/shared/answerDetails";
import { ANSWER_NOTICES_FAILED } from "@/shared/answerNotices";
import { COVER_UPLOAD_FAILED } from "@/shared/coverPhoto";
import { COUNT_FAILED, SEND_FAILED } from "@/shared/hostMessages";
import { palette } from "@/theme/palette";
import { radius, space } from "@/theme/tokens";
import { sheetRequest } from "@/ui/actionSheet.android";
import { dialogRequests, showDialog } from "@/ui/dialog.android";
import { EmojiPicker } from "@/ui/reactions/EmojiPicker";

import { addToCalendar } from "./addToCalendar";
import { announcementSession } from "./announcements/announcementSession";
import { publishMessageSent } from "./calendar/messageSent";
import { sayCalendarAccessOff } from "./calendar/phoneCalendar.android";
import { shell } from "./eventPages.mocks";
import { eachState, EVENT_PAGES, eventPage, EVENTS, inBar, opened, settled, signedIn, signIn, wrote } from "./eventPages.testkit";
import * as photos from "./pickPhoto";
import { usePraying } from "./usePraying";

type Picker = DatePickerDialogProps | TimePickerDialogProps;
let mockPicker: { step: "date" | "time"; props: Picker } | null = null;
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
jest.mock("@/ui/DatePicker", () => jest.requireActual("@/ui/DatePicker.android"));
jest.mock("@/ui/dialog", () => jest.requireActual("@/ui/dialog.android"));
jest.mock("@/ui/FormTitle", () => jest.requireActual("@/ui/FormTitle.android"));
jest.mock("@/ui/sheetEnd", () => jest.requireActual("@/ui/sheetEnd.android"));
jest.mock("./calendar/phoneCalendar", () => jest.requireActual("./calendar/phoneCalendar.android"));
jest.mock("expo-router", () => jest.requireActual("./eventPages.mocks").router);
jest.mock("expo-notifications", () => ({}));
jest.mock("expo-calendar", () => ({ getCalendars: jest.fn(), requestCalendarPermissions: jest.fn(async () => ({ granted: false })) }));
jest.mock("@/services", () => jest.requireActual("./eventPages.mocks").fixtureServices());
jest.mock("@/member/MemberContext", () => {
  const { shell: held } = jest.requireActual("./eventPages.mocks");
  return { useMember: () => held.member, useViewer: () => held.member.viewer };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => jest.requireActual("./eventPages.mocks").shell.window,
}));
jest.mock("react-native-safe-area-context", () => jest.requireActual("./eventPages.mocks").safeArea({ top: 52, bottom: 48, left: 0, right: 0 }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => "https://example.test/photo.jpg", usePhotoLinkState: () => "https://example.test/photo.jpg" }));
// The greeting goes by the clock of the machine the test runs on.
jest.mock("@/shared/format", () => ({ ...jest.requireActual("@/shared/format"), greeting: () => "Good morning" }));
jest.mock("expo-localization", () => jest.requireActual("./eventPages.mocks").localization);
jest.mock("expo-crypto", () => jest.requireActual("./eventPages.mocks").crypto);
jest.mock("expo-image", () => ({ Image: jest.requireActual("./eventPages.mocks").nativeView("image") }));
jest.mock("expo-symbols", () => ({ SymbolView: jest.requireActual("./eventPages.mocks").nativeView("symbol") }));
jest.mock("@expo/ui/jetpack-compose", () => ({
  Host: jest.requireActual("./eventPages.mocks").nativeView("picker"),
  DatePickerDialog: (props: Picker) => {
    mockPicker = { step: "date", props };
    return null;
  },
  TimePickerDialog: (props: Picker) => {
    mockPicker = { step: "time", props };
    return null;
  },
}));

// Each test draws whole pages, which takes long on a busy machine.
jest.setTimeout(60_000);

const PIXEL_8 = { width: 412, height: 915, scale: 2.625, fontScale: 1 };
const SMALL_PHONE = { width: 360, height: 640, scale: 2, fontScale: 1 };
const mode = jest.spyOn(ReactNative, "useColorScheme");
let said: jest.SpyInstance;
let alerted: jest.SpyInstance;
let backs: (() => boolean | null | undefined)[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  shell.window = SMALL_PHONE;
  mode.mockReturnValue("light");
  mockPicker = null;
  backs = [];
  said = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  alerted = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(Dimensions, "get").mockImplementation(() => shell.window);
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_name, listener) => {
    backs.push(listener as () => boolean | null | undefined);
    return { remove: () => (backs = backs.filter((held) => held !== listener)) };
  });
});
afterEach(async () => {
  await act(async () => {
    sheetRequest.get()?.answer();
    dialogRequests.get().forEach((request) => request.answer());
  });
  // No page here may fall back to the phone's own alert.
  expect(alerted).not.toHaveBeenCalled();
});

type Drawn = ReturnType<typeof screen.container.queryAll>[number];
const styleOf = (view: Drawn) => StyleSheet.flatten(view.props.style) ?? {};
const open = async (name: string) => settled(await opened(eventPage(name)));

const onlyIn = (scheme: "light" | "dark") => {
  const other = new Set(Object.values(palette[scheme === "light" ? "dark" : "light"]));
  return Object.values(palette[scheme]).filter((color) => !other.has(color));
};

describe.each(EVENT_PAGES)("the Android %s", (_name, page) => {
  it("draws in each mode with none of the other one's colors, in every state", async () => {
    for (const [scheme, other] of [["dark", "light"], ["light", "dark"]] as const) {
      mode.mockReturnValue(scheme);
      await eachState(page, (state, lines) => {
        expect(onlyIn(other).filter((color) => lines.includes(color)).map((color) => [scheme, state, color])).toEqual([]);
      });
    }
  });
});

const CONTROLS = ["button", "link", "tab", "radio", "checkbox", "switch"];
/** As wide or as high as the view around it makes it. */
const FILLS = 999;
const fillsParent = (style: ReactNative.ViewStyle) => style.position === "absolute" && [style.top, style.bottom, style.left, style.right].every((edge) => edge === 0);

/** How high a control is at the least. */
function tall(view: Drawn): number {
  const style = styleOf(view);
  if (fillsParent(style)) return FILLS;
  // A card is its padding and at least a line, and a box that stretches is as high as the one around it.
  const room = style.padding === space.lg && style.borderRadius === radius.lg ? 2 * space.lg + 20 : style.alignSelf === "stretch" ? styleOf(view.parent!).minHeight : 0;
  return Math.max(...[style.minHeight, style.height, room].map((size) => Number(size ?? 0)));
}

/** How wide a control is at the least, in a window 360 dp wide. */
function across(view: Drawn): number {
  const style = styleOf(view);
  const around = styleOf(view.parent!);
  // The days of a week share the whole window.
  if (style.flex === 1 && around.flexDirection === "row") return SMALL_PHONE.width / view.parent!.children.length;
  // A row, a field and a tab are as wide as their card or their words and padding, and a column stretches what gives no width.
  const stretched = around.flexDirection !== "row" && !around.alignItems && !style.alignSelf && !style.width && !style.minWidth;
  const wide = fillsParent(style) || stretched || view.type === "TextInput" || style.flexDirection === "row" || ["tab", "checkbox"].includes(view.props.accessibilityRole);
  return wide ? FILLS : Math.max(Number(style.minWidth ?? 0), Number(style.width ?? 0));
}

it.each(EVENT_PAGES)("has only targets at least 48 dp each way on the Android %s", async (_name, page) => {
  await settled(await opened(page));
  const targets = screen.container.queryAll(
    (view) => (CONTROLS.includes(view.props.accessibilityRole) || view.type === "TextInput" || /switch/i.test(view.type)) && view.props.testID !== "toolbar-button",
  );
  const small = targets.filter((view) => !(tall(view) >= 48 && across(view) >= 48));
  expect(small.map((view) => [view.props.accessibilityLabel ?? view.props.testID ?? view.type, JSON.stringify(styleOf(view))])).toEqual([]);
});

/** What the iPhone's snapshots hold, by the name of the page and its state. */
const iphone: Record<string, string> = {};
new Function("exports", readFileSync(join(__dirname, "__snapshots__/eventPages.iphone.test.tsx.snap"), "utf8"))(iphone);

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

/** The button that opens the date picker, which on the iPhone is the phone's own control. */
const DATE_BUTTON = /^button (Start time|End time)(, time)?, .*\d:\d\d [AP]M$/;

it.each(EVENT_PAGES)("offers on the Android %s what the iPhone offers, in the same words", async (name, page) => {
  shell.window = PIXEL_8;
  const ours = controls(await settled(await opened(page))).sort();
  // The snapshot is the outline in quotes, with a line before and after.
  const theirs = controls(iphone[`the iPhone's ${name} is drawn as before: ready 1`].slice(2, -2)).sort();
  expect(ours.filter((control) => !DATE_BUTTON.test(control))).toEqual(theirs);
  const isForm = /^(Add event|Edit|Make a copy)/.test(name) && !/item|without/.test(name);
  expect(ours.filter((control) => DATE_BUTTON.test(control))).toHaveLength(isForm ? 2 : 0);
});

const press = async (id: string) => fireEvent.press(screen.getByTestId(id));
const pressLabel = async (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
const type = async (id: string, words: string) => fireEvent.changeText(screen.getByTestId(id), words);
const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
/** The phone's own Back: whether the page took it. */
const systemBack = async () => {
  let taken: boolean | null | undefined = false;
  await act(async () => {
    taken = backs.at(-1)?.();
  });
  return !!taken;
};
/** What TalkBack was given to say, once the wait for a closing sheet is over. */
const spoken = async () => {
  await wait(650);
  return said.mock.calls.map(([words]) => words);
};

const sheet = () => sheetRequest.get()!.options;
const choose = async (label: string) => {
  const request = sheetRequest.get()!;
  await act(async () => request.answer(request.options.options.indexOf(label)));
  await wait(0);
};
const red = () => [sheet().destructiveButtonIndex ?? []].flat().map((at) => sheet().options[at]);
const marked = () => sheet().options[sheet().selectedIndex!];

const dialog = () => dialogRequests.get()[0];
const inDialog = () => {
  const { title, message, buttons } = dialog();
  return [title, message, ...buttons.map(({ text, style }) => (style === "destructive" ? `${text} (red)` : text))];
};
const answerDialog = async (button?: string) => {
  const request = dialog();
  await act(async () => request.answer(button === undefined ? undefined : request.buttons.findIndex(({ text }) => text === button)));
  await wait(0);
};
const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
const OK = { ok: true as const };
const pressPerson = () => fireEvent.press(screen.getAllByRole("button").find((view) => view.props.testID !== "toolbar-button")!);
const REFUSED = { ok: false as const, message: "Couldn’t save. Try again." };
const never = () => new Promise<never>(() => {});

it("leaves no alert of the phone's own on these pages", () => {
  const files = [
    "calendar/EventForm.tsx", "calendar/EventManage.tsx", "calendar/SendMessageForm.tsx", "calendar/useCancelAction.ts", "calendar/QuestionsSection.tsx",
    "calendar/WhatsNeeded.tsx", "calendar/CalendarList.tsx", "EventDetail.tsx", "calendar/CoverPhotoField.tsx", "calendar/DownloadAttendeeList.tsx",
    "announcements/AnnouncementResponses.tsx", "home/StartingNow.tsx", "addToCalendar.ts", "../app/(member)/g/[groupId]/(home)/index.tsx", "../app/(member)/subscribe-calendar.tsx",
  ];
  for (const file of files) expect([file, /\bAlert\b/.test(readFileSync(join(__dirname, file), "utf8"))]).toEqual([file, false]);
});

describe("the system Back", () => {
  it.each([
    ["Add event", "event-title", ["Leave without saving?", "Your changes to this event will be lost.", "Keep editing", "Leave without saving (red)"], "Leave without saving"],
    ["Edit event", "event-title", ["Leave without saving?", "Your changes to this event will be lost.", "Keep editing", "Leave without saving (red)"], "Leave without saving"],
    ["Send a message", "event-message-text", expect.anything(), null],
  ] as const)("asks on %s what Cancel asks once something changed, and leaves before that", async (name, field, words, leave) => {
    await open(name);
    expect(await systemBack()).toBe(false);
    await type(field, "Changed");
    expect(await systemBack()).toBe(true);
    const byBack = inDialog();
    expect(byBack).toEqual(words);
    expect(dialog().cancelable).toBe(true);
    await answerDialog();
    expect(screen.getByTestId(field).props.value).toBe("Changed");
    expect(shell.router.back).not.toHaveBeenCalled();

    await fireEvent.press(inBar("Cancel"));
    expect(inDialog()).toEqual(byBack);
    await answerDialog(leave ?? dialog().buttons.find(({ style }) => style === "destructive")!.text);
    expect(shell.router.back).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Edit event", "event-title"],
    ["Send a message", "event-message-text"],
  ])("asks once on %s when Back and Cancel are pressed again before the question is drawn, and leaves one page", async (name, field) => {
    await open(name);
    await type(field, "Changed");
    await systemBack();
    await systemBack();
    await fireEvent.press(inBar("Cancel"));
    expect(dialogRequests.get()).toHaveLength(1);
    await answerDialog(dialog().buttons.find(({ style }) => style === "destructive")!.text);
    expect([dialogRequests.get(), shell.router.back.mock.calls.length]).toEqual([[], 1]);
  });

  const modal = () => screen.container.queryAll((view) => typeof view.props.onRequestClose === "function")[0];

  it("closes the sheet that tells people, writing nothing and staying on the page, but not while it runs", async () => {
    const check = wrote("checkTell").mockResolvedValue("nobody");
    const cancel = wrote("changeCancelled").mockImplementation(never);
    await open("an event as its host");
    await fireEvent.press(inBar("Cancel event"));
    await wait(0);
    await fireEvent(modal(), "requestClose");
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
    expect([cancel.mock.calls, shell.router.back.mock.calls]).toEqual([[], []]);

    await fireEvent.press(inBar("Cancel event"));
    await wait(0);
    await press("tell-confirm");
    expect(cancel).toHaveBeenCalledTimes(1);
    await fireEvent(modal(), "requestClose");
    expect(screen.getByTestId("tell-sheet")).toBeTruthy();
    for (const spy of [check, cancel]) spy.mockRestore();
  });

  it("closes the emoji picker, choosing nothing", async () => {
    const [onClose, onSelect] = [jest.fn(), jest.fn()];
    await settled(<EmojiPicker open onClose={onClose} onSelect={onSelect} skinTone={0} onSkinToneChange={() => {}} load={async () => []} />);
    await fireEvent(modal(), "requestClose");
    expect([onClose.mock.calls.length, onSelect.mock.calls.length, shell.router.back.mock.calls.length]).toEqual([1, 0, 0]);
  });

  it("does nothing while the event saves", async () => {
    const saving = wrote("addEvent").mockImplementation(never);
    await open("Add event");
    await type("event-title", "Picnic");
    await fireEvent.press(inBar("Save"));
    expect(saving).toHaveBeenCalledTimes(1);
    expect(await systemBack()).toBe(true);
    expect([dialogRequests.get(), shell.router.back.mock.calls]).toEqual([[], []]);
    saving.mockRestore();
  });

  it.each([
    ["Edit item", "changeEventItem", () => fireEvent.press(inBar("Save"))],
    ["Sign up for an item", "signUpForItem", () => fireEvent.press(inBar("Sign up"))],
    ["Assign someone", "assignItem", () => pressPerson()],
  ] as const)("does nothing while %s saves, and leaves it without asking before that", async (name, write, save) => {
    const saving = wrote(write).mockImplementation(never);
    await open(name);
    expect(await systemBack()).toBe(false);
    await save();
    await wait(0);
    expect(saving).toHaveBeenCalledTimes(1);
    expect(await systemBack()).toBe(true);
    expect(dialogRequests.get()).toEqual([]);
    saving.mockRestore();
  });
});

describe("the event form's dates", () => {
  // The phone is in another zone than the church, whatever the zone of the machine the test runs on.
  const machineZone = Settings.defaultZone;
  beforeEach(() => (Settings.defaultZone = "Asia/Tokyo"));
  afterEach(() => (Settings.defaultZone = machineZone));

  const pick = async (date: string, clock?: [number, number]) => {
    expect(mockPicker!.step).toBe("date");
    await act(async () => mockPicker!.props.onDateSelected?.(new Date(`${date}T00:00:00Z`)));
    if (!clock) return;
    expect(mockPicker!.step).toBe("time");
    await act(async () => mockPicker!.props.onDateSelected?.(new Date(2026, 0, 15, ...clock)));
  };
  const cancelPicker = () => act(async () => mockPicker!.props.onDismissRequest?.());
  const shown = (id: string) => screen.getByTestId(id).props.accessibilityLabel;

  it("keep their value when either step is cancelled", async () => {
    await open("Add event");
    for (const id of ["event-start", "event-end"]) {
      const before = shown(id);
      await press(id);
      await cancelPicker();
      await press(id);
      await pick("2026-12-27");
      await cancelPicker();
      expect(shown(id)).toBe(before);
    }
    expect(await systemBack()).toBe(false);
  });

  it("are saved in the church's time zone", async () => {
    const add = wrote("addEvent").mockResolvedValue(OK);
    await open("Add event");
    await type("event-title", "Picnic");
    await press("event-start");
    await pick("2026-12-27", [15, 15]);
    await press("event-end");
    await pick("2026-12-27", [16, 45]);
    expect([shown("event-start"), shown("event-end")]).toEqual(["Start time, Sun, Dec 27, 2026, 3:15 PM", "End time, Sun, Dec 27, 2026, 4:45 PM"]);
    await fireEvent.press(inBar("Save"));
    await wait(0);
    const [, , row] = add.mock.calls[0] as unknown[] as { start_time: string; end_time: string }[];
    expect([row.start_time, row.end_time].map((time) => new Date(time).toISOString())).toEqual(["2026-12-27T20:15:00.000Z", "2026-12-27T21:45:00.000Z"]);
    expect(shell.router.back).toHaveBeenCalledTimes(1);
    add.mockRestore();
  });

  it("ask for the end of a repeating event the same way, and save it in the church's time zone", async () => {
    const add = wrote("addEvent").mockResolvedValue(OK);
    await open("Add event");
    await type("event-title", "Picnic");
    await fireEvent(screen.getByTestId("event-repeats"), "valueChange", true);
    await press("event-ends");
    await choose(sheet().options.find((label) => /date/i.test(label))!);
    const until = shown("event-until");
    await press("event-until");
    await pick("2027-01-31");
    await cancelPicker();
    expect(shown("event-until")).toBe(until);
    await press("event-until");
    await pick("2027-01-31", [9, 0]);
    expect(shown("event-until")).toBe("Repeat until, Sun, Jan 31, 2027, 9:00 AM");
    await fireEvent.press(inBar("Save"));
    await wait(0);
    expect(add).toHaveBeenCalledTimes(1);
    expect((add.mock.calls[0] as unknown[])[2]).toMatchObject({ recurrence_end_mode: "until", recurrence_until: "2027-01-31T14:00:00.000Z" });
    add.mockRestore();
  });

  it("ask for the reply-by date the same way, and save it in the church's time zone", async () => {
    const save = wrote("saveEvent").mockResolvedValue(OK);
    await open("Edit an event with questions");
    await fireEvent(screen.getByTestId("event-reply-by"), "valueChange", true);
    const replyBy = shown("event-reply-by-date");
    await press("event-reply-by-date");
    await cancelPicker();
    expect(shown("event-reply-by-date")).toBe(replyBy);
    await press("event-reply-by-date");
    await pick("2026-12-26", [12, 0]);
    expect(shown("event-reply-by-date")).toBe("Reply by, Sat, Dec 26, 2026, 12:00 PM");
    await fireEvent.press(inBar("Save"));
    await wait(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0] as unknown[])[3]).toMatchObject({ reply_by: "2026-12-26T17:00:00.000Z" });
    save.mockRestore();
  });

  it("keep the church's time of day that a copy is given before its date", async () => {
    await open("Make a copy");
    await press("event-start-clock");
    await act(async () => mockPicker!.props.onDateSelected?.(new Date(2026, 0, 15, 15, 15)));
    expect(shown("event-start-clock")).toBe("Start time, time, 3:15 PM");
    await press("event-start");
    await pressLabel(/^Thursday, December 31/);
    expect(shown("event-start")).toBe("Start time, Thu, Dec 31, 2026, 3:15 PM");
  });

  it("fit seven days 48 dp wide when a copy has no date yet", async () => {
    await open("Make a copy");
    await press("event-start");
    const grid = screen.getByLabelText(/^(Today, )?Thursday, December 17/).parent!.parent!.parent!;
    const over = -Number(styleOf(grid).marginHorizontal) - Number(styleOf(grid.parent!).marginHorizontal);
    const card = SMALL_PHONE.width - 2 * space.lg - 2 * space.lg;
    expect((card + 2 * over) / 7).toBeGreaterThanOrEqual(48);
  });
});

describe("a list of choices", () => {
  it("shows all of them and marks the one in force", async () => {
    await open("Add event");
    await fireEvent(screen.getByTestId("event-repeats"), "valueChange", true);
    for (const [id, count] of [["event-reminder", 5], ["event-frequency", 5], ["event-ends", 4]] as const) {
      await press(id);
      expect([id, sheet().options.length]).toEqual([id, count]);
      const [last] = sheet().options.slice(0, -1).filter((label) => label !== marked()).slice(-1);
      expect(marked()).toBeTruthy();
      expect(sheet().options).not.toContain("More");
      await choose(last);
      await press(id);
      expect(marked()).toBe(last);
      await choose("Cancel");
    }
  });

  it("marks the event's contact", async () => {
    await open("Edit one date");
    await press("event-contact");
    expect(marked()).toBe("Local Admin");
  });

  it("shows what deletes or cancels in red in the event's menu", async () => {
    await open("an event as its host");
    const choices = screen.getByTestId("toolbar-menu").queryAll((view) => view.props.testID === "toolbar-button");
    expect(choices.map((choice) => [choice.props.accessibilityLabel, !!choice.props.destructive])).toEqual([
      ["Edit event", false],
      ["Make a copy", false],
      ["Cancel event", true],
      ["Delete event", true],
    ]);
  });

  it.each(["light", "dark"] as const)("draws the event's menu in the app's own colors in %s", async (scheme) => {
    mode.mockReturnValue(scheme);
    await open("an event as its host");
    expect(screen.getByTestId("toolbar-right").props).toMatchObject({ tintColor: palette[scheme].espresso, backgroundColor: palette[scheme].paper });
  });

  it("shows both deletes of a repeating item in red, and deletes nothing when closed", async () => {
    const remove = wrote("deleteEventItem").mockResolvedValue(OK);
    await signedInWeeklyItems();
    await pressLabel(/^Delete item, /);
    expect(red()).toEqual(sheet().options.slice(0, 2));
    await act(async () => sheetRequest.get()!.answer());
    expect(remove).not.toHaveBeenCalled();
    remove.mockRestore();
  });
});

describe("the event beside the calendar, on a wide window", () => {
  it("offers the host's actions in a sheet, with what cancels or deletes in red, and does nothing when closed", async () => {
    shell.window = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    await open("Calendar for all groups");
    await fireEvent.press(screen.getAllByText("Potluck Dinner")[0]);
    await wait(0);
    await press("event-actions");
    expect(sheet().options).toEqual(["Edit event", "Make a copy", "Cancel event", "Delete event", "Close"]);
    expect(red()).toEqual(["Cancel event", "Delete event"]);
    await act(async () => sheetRequest.get()!.answer());
    expect([dialogRequests.get(), shell.router.push.mock.calls]).toEqual([[], []]);
  });
});

/** The weekly event as its host, with a list whose item is on every date. */
async function signedInWeeklyItems() {
  const held = await opened({ ...eventPage("a date of a repeating event"), as: "admin" });
  const list = await backend.eventItems(EVENTS.potluck, "2027-01-02");
  const items = wrote("eventItems").mockResolvedValue({ ...list!, items: [{ ...list!.items[0], is_every_date: true }], sign_ups: [] });
  await settled(held);
  items.mockRestore();
}

describe("a question or a failure, in the Material dialog", () => {
  it("asks before a comment is deleted, and Back keeps it", async () => {
    const remove = wrote("deleteAnnouncementComment").mockResolvedValue(REFUSED);
    await open("an announcement as a leader");
    await press("announcement-comment-delete");
    expect(inDialog()).toEqual(["Delete this comment?", "It’s gone for good, for you and for everyone in the group.", "Cancel", "Delete comment (red)"]);
    await answerDialog();
    expect(remove).not.toHaveBeenCalled();
    await press("announcement-comment-delete");
    await answerDialog("Delete comment");
    expect(remove).toHaveBeenCalledTimes(1);
    expect(inDialog()).toEqual(["Not deleted", REFUSED.message, "OK"]);
    remove.mockRestore();
  });

  it("says when a reaction was not saved", async () => {
    const react = wrote("setAnnouncementReaction").mockResolvedValue(REFUSED);
    await open("an announcement as a leader");
    await press("reaction-👍");
    await wait(0);
    expect(inDialog()).toEqual(["Not saved", REFUSED.message, "OK"]);
    react.mockRestore();
  });

  it("says when an answer was not saved, on the event and on Home", async () => {
    const reply = wrote("setReply").mockResolvedValue(REFUSED);
    const household = wrote("setHouseholdReply").mockResolvedValue(REFUSED);
    for (const [name, button] of [
      ["a date of a repeating event", "event-reply-yes"],
      ["Home as a member", `home-reply-${EVENTS.retreat}-maybe`],
    ]) {
      await open(name);
      await press(button);
      await wait(0);
      expect([name, ...inDialog()]).toEqual([name, "Not saved", REFUSED.message, "OK"]);
      await answerDialog("OK");
    }
    for (const spy of [reply, household]) spy.mockRestore();
  });

  it("says when an answer was not saved in the calendar's list", async () => {
    const reply = wrote("setReply").mockResolvedValue(REFUSED);
    await open("Calendar for all groups");
    await fireEvent.press(screen.getAllByText("Maybe")[0]);
    await wait(0);
    expect(inDialog()).toEqual(["Not saved", REFUSED.message, "OK"]);
    reply.mockRestore();
  });

  it("says calendar access is off when an event is added, with Android's own buttons", async () => {
    await act(async () => addToCalendar({ id: "e1", title: "Potluck", start_time: "2027-01-10T15:00:00Z" } as never));
    expect(inDialog()).toEqual(["Calendar access is off", expect.any(String), "Cancel", "Open Settings"]);
  });

  it("says when the Subscribe link could not be shared", async () => {
    const opening = jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no app"));
    const sharing = jest.spyOn(Share, "share").mockRejectedValue(new Error("no"));
    await open("Subscribe from an event");
    await press("subscribe-event");
    await wait(0);
    await pressLabel("Share link");
    await wait(0);
    expect(inDialog()).toEqual(["Couldn’t share your calendar link", "Try again.", "OK"]);
    for (const spy of [opening, sharing]) spy.mockRestore();
  });

  it("leaves the alert of a page that is not one of these", async () => {
    sayCalendarAccessOff();
    expect(alerted).toHaveBeenCalledTimes(1);
    alerted.mockClear();
    await act(async () => sayCalendarAccessOff(showDialog));
    expect(dialog().buttons.length).toBeGreaterThan(0);

    const pray = wrote("setPraying").mockResolvedValue(REFUSED);
    await signIn("henry", 0);
    const { result } = await renderHook(() => usePraying(signedIn.viewer, () => {}));
    await act(async () => result.current.toggle({ id: "r1", i_am_praying: false } as never));
    expect(alerted.mock.calls).toEqual([["Not saved", REFUSED.message]]);
    alerted.mockClear();
    pray.mockRestore();
  });

  it("says when I'm praying was not saved on Home", async () => {
    const pray = wrote("setPraying").mockResolvedValue(REFUSED);
    await open("Home as a member");
    await fireEvent.press(screen.getAllByLabelText(/praying/i).find((view) => view.props.accessibilityRole === "button")!);
    await wait(0);
    expect(inDialog()).toEqual([expect.any(String), REFUSED.message, "OK"]);
    pray.mockRestore();
  });

  it("asks before a cancelled event is removed from the calendar", async () => {
    const change = wrote("changeCancelled").mockResolvedValue(REFUSED);
    await open("a cancelled event as its host");
    await press("event-remove");
    expect(inDialog()[0]).toBe("Remove from your calendar?");
    expect(inDialog()).toHaveLength(4);
    expect(inDialog()[3]).toMatch(/\(red\)$/);
    await answerDialog();
    expect(change).not.toHaveBeenCalled();
    await press("event-remove");
    await answerDialog(dialog().buttons[1].text);
    expect(change).toHaveBeenCalledTimes(1);
    expect(inDialog().slice(1)).toEqual([REFUSED.message, "OK"]);
    change.mockRestore();
  });

  it("asks before a question with answers is deleted", async () => {
    const remove = wrote("deleteEventQuestion").mockResolvedValue(REFUSED);
    await open("Edit an event with questions");
    await press("question-1-delete");
    expect(inDialog().slice(1)).toEqual([undefined, "Cancel", "Delete question (red)"]);
    await answerDialog("Delete question");
    await wait(0);
    expect(inDialog()).toEqual(["Not deleted", REFUSED.message, "OK"]);
    remove.mockRestore();
  });

  it("asks before an item with sign-ups is deleted", async () => {
    const remove = wrote("deleteEventItem").mockResolvedValue(OK);
    await open("an event as its host");
    await pressLabel("Delete item, Dessert");
    await wait(0);
    expect(inDialog()).toEqual(["Delete this item?", expect.any(String), "Cancel", "Delete item (red)"]);
    await answerDialog();
    expect(remove).not.toHaveBeenCalled();
    remove.mockRestore();
  });

  it("stays open on Back after a delete that could not tell everyone, and OK leaves the page", async () => {
    const check = wrote("checkTell").mockResolvedValue("ask");
    const remove = wrote("actAndTell").mockResolvedValue({ ok: true, missed: true });
    await open("an event as its host");
    await fireEvent.press(inBar("Delete event"));
    await wait(0);
    await fireEvent(screen.getByTestId("tell-switch"), "valueChange", true);
    await press("tell-confirm");
    await wait(0);
    expect(inDialog()).toEqual(["Done, but some people weren’t told.", undefined, "OK"]);
    expect(dialog().cancelable).toBe(false);
    expect(shell.router.back).not.toHaveBeenCalled();
    await answerDialog("OK");
    expect(shell.router.back).toHaveBeenCalledTimes(1);
    for (const spy of [check, remove]) spy.mockRestore();
  });

  it("stays open on Back after a save where something else failed, and OK leaves the page", async () => {
    const check = wrote("checkTell").mockResolvedValue("ask");
    const save = wrote("actAndTell").mockResolvedValue({ ok: true, missed: true });
    await open("Edit event");
    await type("event-location", "Room 12");
    await fireEvent.press(inBar("Save"));
    await wait(0);
    await fireEvent(screen.getByTestId("tell-switch"), "valueChange", true);
    await press("tell-confirm");
    await wait(0);
    expect(inDialog()).toEqual(["Saved, but some people weren’t told.", undefined, "OK"]);
    expect(dialog().cancelable).toBe(false);
    await answerDialog("OK");
    expect(shell.router.back).toHaveBeenCalledTimes(1);
    for (const spy of [check, save]) spy.mockRestore();
  });

  it("closes on Back after a cancel that could not tell everyone, and stays on the page", async () => {
    const check = wrote("checkTell").mockResolvedValue("ask");
    const cancel = wrote("actAndTell").mockResolvedValue({ ok: true, missed: true });
    await open("an event as its host");
    await fireEvent.press(inBar("Cancel event"));
    await wait(0);
    await fireEvent(screen.getByTestId("tell-switch"), "valueChange", true);
    await press("tell-confirm");
    await wait(0);
    expect(inDialog()).toEqual(["Done, but some people weren’t told.", undefined, "OK"]);
    expect(dialog().cancelable).toBe(true);
    await answerDialog();
    expect(shell.router.back).not.toHaveBeenCalled();
    for (const spy of [check, cancel]) spy.mockRestore();
  });
});

describe("the bars and the keyboard", () => {
  it("leave the sheet that tells people clear of both, with a field that scrolls above the keyboard", async () => {
    const check = wrote("checkTell").mockResolvedValue("ask");
    await open("an event as its host");
    await fireEvent.press(inBar("Cancel event"));
    await wait(0);
    const held = screen.getByTestId("tell-sheet");
    expect(styleOf(held)).toMatchObject({ backgroundColor: palette.light.card, borderTopLeftRadius: 28, flexShrink: 1 });
    expect(held.queryAll((view) => view.props.testID === "tell-confirm")).toHaveLength(1);
    const under = screen.container.queryAll((view) => styleOf(view).height === 48 && styleOf(view).position === "absolute" && styleOf(view).backgroundColor === palette.light.card);
    expect(under).toHaveLength(1);
    check.mockRestore();
  });

  it("end the sheet that tells people where the keyboard starts, with the note and the button above it", async () => {
    const shown: ((event: { endCoordinates: { screenY: number } }) => void)[] = [];
    const listen = jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, heard: (typeof shown)[number]) => {
      if (name === "keyboardDidShow") shown.push(heard);
      return { remove: () => {} };
    }) as never);
    const measure = jest
      .spyOn(View.prototype as unknown as HostInstance, "measureInWindow")
      .mockImplementation((callback) => callback(0, 0, SMALL_PHONE.width, SMALL_PHONE.height));
    const check = wrote("checkTell").mockResolvedValue("ask");
    await open("an event as its host");
    await fireEvent.press(inBar("Cancel event"));
    await wait(0);
    await fireEvent(screen.getByTestId("tell-switch"), "valueChange", true);
    await fireEvent(screen.getByTestId("tell-note"), "focus");
    await act(async () => shown.forEach((heard) => heard({ endCoordinates: { screenY: 380 } })));
    const held = screen.getByTestId("tell-sheet");
    for (const id of ["tell-note", "tell-confirm"]) expect(held.queryAll((view) => view.props.testID === id)).toHaveLength(1);
    expect(styleOf(held.parent!.parent!).paddingBottom).toBe(SMALL_PHONE.height - 380);
    for (const spy of [check, measure, listen]) spy.mockRestore();
  });

  it.each(["Subscribe", "Subscribe from an event", "Cancelled events"])("leave the end of %s in view", async (name) => {
    await open(name);
    const ends = screen.container.queryAll((view) => [view.props.contentContainerStyle, view.props.style].some((style) => StyleSheet.flatten(style)?.paddingBottom === space.lg + 48));
    expect(ends.length).toBeGreaterThan(0);
  });

  it("leave the emoji picker clear of the status bar", async () => {
    await open("the emoji picker");
    expect(screen.container.queryAll((view) => styleOf(view).paddingTop === 52).length).toBeGreaterThan(0);
  });
});

describe("at the largest text on a small phone", () => {
  const CUT_ON_PURPOSE = new Set(["Home as a member", "Home as a leader", "Home for all groups", "Announcements", "Announcements as a leader"]);

  it.each(EVENT_PAGES.filter(([name]) => !CUT_ON_PURPOSE.has(name)))("cuts no words short on %s, and keeps every control", async (_name, page) => {
    const before = controls(await settled(await opened(page))).sort();
    shell.window = { ...SMALL_PHONE, fontScale: 2 };
    expect(controls(await settled(await opened(page))).sort()).toEqual(before);
    expect(screen.container.queryAll((view) => Number(view.props.numberOfLines) > 0 || view.props.allowFontScaling === false).map((view) => view.children)).toEqual([]);
  });

  it.each([
    ["Add event", "Add event"],
    ["Edit event", "Edit event"],
    ["Make a copy", "Add event"],
    ["Assign someone", "Assign someone"],
  ])("gives %s its title on the page, where it can wrap", async (name, title) => {
    shell.window = { ...SMALL_PHONE, fontScale: 2 };
    await open(name);
    expect(screen.getAllByRole("header", { name: title })).toHaveLength(1);
  });
});

describe("what TalkBack reads", () => {
  it("is one announcement for a failed save", async () => {
    const add = wrote("addEvent").mockResolvedValue(REFUSED);
    await open("Add event");
    await type("event-title", "Picnic");
    await fireEvent.press(inBar("Save"));
    expect(await spoken()).toEqual([REFUSED.message]);
    add.mockRestore();
  });

  const reading = (held: object) => Object.entries(held).forEach(([read, answer]) => wrote(read as keyof typeof backend).mockResolvedValue(answer));
  /** What each page says after something on it worked or failed, each time once. */
  const NOTICES: [what: string, page: string, cause: () => Promise<unknown>, words: string][] = [
    ["a refused answer to the sheet that tells people", "an event as its host", async () => {
      reading({ checkTell: "nobody", changeCancelled: REFUSED });
      await fireEvent.press(inBar("Cancel event"));
      await wait(0);
      await press("tell-confirm");
    }, REFUSED.message],
    ["a calendar link that was not made", "Subscribe", async () => {
      reading({ calendarLinkToken: REFUSED, calendarLinkTokenCurrent: false });
      await fireEvent.press(screen.getAllByTestId(/^subscribe-/)[0]);
    }, REFUSED.message],
    ["a calendar link no app opens", "Subscribe", async () => {
      jest.spyOn(Linking, "openURL").mockRejectedValueOnce(new Error("no app"));
      await fireEvent.press(screen.getAllByTestId(/^subscribe-/)[0]);
    }, "No calendar app opened the link"],
    ["an item that was not saved", "Edit item", async () => {
      reading({ changeEventItem: REFUSED });
      await fireEvent.press(inBar("Save"));
    }, REFUSED.message],
    ["a person who was not assigned", "Assign someone", async () => {
      reading({ assignItem: REFUSED });
      await pressPerson();
    }, REFUSED.message],
    ["a choice about answers that was not saved", "an event as its host", async () => {
      reading({ saveAnswerChoice: REFUSED });
      const tabs = screen.getByTestId("answer-notices").queryAll((view) => view.props.accessibilityRole === "tab");
      await fireEvent.press(tabs.find((tab) => !tab.props.accessibilityState.selected)!);
    }, ANSWER_NOTICES_FAILED],
    ["a message that was sent", "an event as its host", async () => {
      await act(async () => publishMessageSent({ rootId: EVENTS.potluck, date: "", result: { sent: 3, waiting: 0, missed: 0 } }));
    }, "Sent to 3 people."],
    ["a message that was not sent", "Send a message", async () => {
      reading({ hostMessageCount: { people: 3, notified: 3, emailed: 0, unreachable: 0 } });
      wrote("sendHostMessage").mockRejectedValue(new Error("offline"));
      await fireEvent.press(screen.getAllByRole("tab")[0]);
      await type("event-message-text", "Bring a chair.");
      await fireEvent.press(screen.getAllByTestId("toolbar-button").find((button) => /^Send/.test(button.props.accessibilityLabel))!);
      expect(backend.sendHostMessage).toHaveBeenCalledTimes(1);
    }, SEND_FAILED],
    ["people who could not be counted", "Send a message", async () => {
      wrote("hostMessageCount").mockRejectedValue(new Error("offline"));
      await fireEvent.press(screen.getAllByRole("tab")[0]);
    }, COUNT_FAILED],
    ["an announcement that was saved", "Announcements as a leader", async () => {
      await act(async () => announcementSession.say({ kind: "success", text: "Announcement published." }));
    }, "Announcement published."],
    ["a comment that was not posted", "an announcement as a leader", async () => {
      reading({ addAnnouncementComment: REFUSED });
      await type("announcement-comment-input", "Amen");
      await press("announcement-comment-post");
    }, REFUSED.message],
    ["a comment that was not changed", "an announcement as a leader", async () => {
      await type("announcement-comment-input", "Amen");
      await press("announcement-comment-post");
      await wait(0);
      reading({ saveAnnouncementComment: REFUSED });
      await fireEvent.press(screen.getAllByTestId("announcement-comment-edit")[0]);
      await type("announcement-comment-edit-input", "Amen to that");
      await press("announcement-comment-save");
    }, REFUSED.message],
    ["a co-host who was not added", "Edit event", async () => {
      reading({ addCoHost: REFUSED });
      await press("add-co-host");
      await wait(0);
      await fireEvent.changeText(screen.getByTestId("co-host-search"), "Henry");
      await wait(650);
      said.mockClear();
      await fireEvent.press(screen.getByLabelText(/^Add Henry/));
    }, REFUSED.message],
    ["an event with no title", "Add event", async () => {
      await type("event-title", "");
      await fireEvent.press(inBar("Save"));
    }, "Enter a title."],
    ["a required question left empty", "an event with questions", async () => {
      await press("event-reply-yes");
      await wait(0);
      await press("event-save-answer");
    }, ANSWER_REQUIRED],
    ["a press past the most others a household can bring", "an event with head counts", async () => {
      await press("event-reply-yes");
      for (let n = 0; n < 4; n += 1) await press("others-adults-increase");
    }, "You can bring up to 3 others."],
    ["childcare for more kids than are coming", "an event with head counts", async () => {
      await press("event-reply-yes");
      await press("childcare-yes");
      await press("event-save-answer");
    }, "Enter no more kids than are coming."],
  ];

  describe("once", () => {
    beforeEach(() => announcementSession.wrote(GROUP_A, null));
    afterEach(() => jest.restoreAllMocks());

    it.each(NOTICES)("is %s", async (_what, page, cause, words) => {
      await open(page);
      await cause();
      expect(await spoken()).toEqual([words]);
    });

    it("is an emoji list that did not load", async () => {
      await settled(<EmojiPicker open onClose={() => {}} onSelect={() => {}} skinTone={0} onSkinToneChange={() => {}} load={() => Promise.reject(new Error("no"))} />);
      expect(await spoken()).toEqual(["The emoji list couldn’t load."]);
    });
  });

  it("is the same words again when a comment is refused twice", async () => {
    await open("an announcement as a leader");
    const words = "Write your comment first.";
    for (const times of [[words], [words, words]]) {
      await press("announcement-comment-post");
      expect(await spoken()).toEqual(times);
    }
  });

  it("is the same words again when a cropped photo is not saved twice", async () => {
    const crop = jest.spyOn(photos, "cropToJpeg").mockRejectedValue(new Error("no"));
    await open("Crop photo");
    const words = COVER_UPLOAD_FAILED.replace("'", "’");
    for (const times of [[words], [words, words]]) {
      await press("cover-crop-save");
      expect(await spoken()).toEqual(times);
    }
    crop.mockRestore();
  });

  it("is the same words again when the event form is refused twice, and nothing once it is closed", async () => {
    await open("Add event");
    await type("event-title", "");
    const words = "Enter a title.";
    for (const times of [[words], [words, words]]) {
      await fireEvent.press(inBar("Save"));
      expect(await spoken()).toEqual(times);
    }
    await fireEvent.press(inBar("Save"));
    await screen.unmount();
    expect(await spoken()).toEqual([words, words]);
  });

  it("is the dates that kept the earlier others coming, and nothing when the page opens", async () => {
    await open("a date of a repeating event");
    expect(await spoken()).toEqual([]);
    const save = wrote("setEveryDate").mockResolvedValue({ ok: true, refused: [{ occurrence_date: "2026-12-31", starts_at: "2027-01-01T01:00:00.000Z", spots_left: 1 }] });
    for (const times of [1, 2]) {
      await press("every-date-no");
      const words = await spoken();
      expect(words).toHaveLength(times);
      expect(words.at(-1)).toMatch(/^Only 1 spot is left on .*\. That date keeps your earlier others coming\./);
    }
    save.mockRestore();
  });

  it("is one announcement for a restored event", async () => {
    const check = wrote("checkTell").mockResolvedValue("nobody");
    const change = wrote("changeCancelled").mockResolvedValue(OK);
    await open("a cancelled event as its host");
    await press("event-restore");
    await wait(0);
    await press("tell-confirm");
    expect(await spoken()).toHaveLength(1);
    expect(screen.container.queryAll((view) => view.props.testID === "event-cancel-status" && !!view.props.accessibilityLiveRegion)).toEqual([]);
    for (const spy of [check, change]) spy.mockRestore();
  });

  it("is one announcement for an item that was not deleted", async () => {
    const count = wrote("itemSignUpCount").mockResolvedValue(0);
    const remove = wrote("deleteEventItem").mockResolvedValue(REFUSED);
    await open("an event as its host");
    await pressLabel("Delete item, Dessert");
    expect(await spoken()).toEqual([REFUSED.message]);
    for (const spy of [count, remove]) spy.mockRestore();
  });
});

describe("what a member without permission gets", () => {
  it("is the event with no host tools", async () => {
    await open("an event as a member");
    for (const label of ["Edit event", "Cancel event", "Delete event", "Make a copy"]) expect(screen.queryByLabelText(label)).toBeNull();
    for (const id of ["toolbar-menu", "event-send-message", "event-download-list"]) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByTestId("map")).toBeNull();
  });

  it("is no Add on the calendar or the announcements", async () => {
    for (const name of ["Calendar in List", "Announcements"]) {
      await open(name);
      expect(screen.queryByLabelText(/^Add (event|announcement)$/)).toBeNull();
    }
  });
});
