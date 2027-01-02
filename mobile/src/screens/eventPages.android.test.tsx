import { readFileSync } from "fs";
import { join } from "path";

import type { DatePickerDialogProps, TimePickerDialogProps } from "@expo/ui/jetpack-compose";
import { act, fireEvent, renderHook, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { AccessibilityInfo, Alert, BackHandler, Dimensions, StyleSheet } from "react-native";

import { backend } from "@/services";
import { palette } from "@/theme/palette";
import { radius, space } from "@/theme/tokens";
import { sheetRequest } from "@/ui/actionSheet.android";
import { dialogRequests, showDialog } from "@/ui/dialog.android";

import { sayCalendarAccessOff } from "./calendar/phoneCalendar.android";
import { shell } from "./eventPages.mocks";
import { eachState, EVENT_PAGES, eventPage, EVENTS, inBar, opened, settled, signedIn, signIn, wrote } from "./eventPages.testkit";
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
const OK = { ok: true as const };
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

  it("does nothing while an item or a sign-up saves, and leaves an item form without asking", async () => {
    const saving = wrote("changeEventItem").mockImplementation(never);
    await open("Edit item");
    expect(await systemBack()).toBe(false);
    await fireEvent.press(inBar("Save"));
    await wait(0);
    expect(saving).toHaveBeenCalledTimes(1);
    expect(await systemBack()).toBe(true);
    expect(dialogRequests.get()).toEqual([]);
    saving.mockRestore();
  });
});

describe("the event form's dates", () => {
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

  it("ask for the end of a repeating event and for the reply-by date the same way", async () => {
    await open("Add event");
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

    await open("Edit an event with questions");
    await fireEvent(screen.getByTestId("event-reply-by"), "valueChange", true);
    const replyBy = shown("event-reply-by-date");
    await press("event-reply-by-date");
    await cancelPicker();
    expect(shown("event-reply-by-date")).toBe(replyBy);
    await press("event-reply-by-date");
    await pick("2026-12-26", [12, 0]);
    expect(shown("event-reply-by-date")).toBe("Reply by, Sat, Dec 26, 2026, 12:00 PM");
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

  it.each(["Add event", "Edit event", "Make a copy"])("gives %s its title on the page, where it can wrap", async (name) => {
    shell.window = { ...SMALL_PHONE, fontScale: 2 };
    await open(name);
    expect(screen.getAllByRole("header").length).toBeGreaterThan(0);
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

  it("is one announcement for a message that was not sent", async () => {
    const count = wrote("hostMessageCount").mockRejectedValue(new Error("offline"));
    await open("Send a message");
    await fireEvent.press(screen.getAllByRole("tab")[0] ?? screen.getAllByRole("radio")[0]);
    expect(await spoken()).toHaveLength(1);
    count.mockRestore();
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
