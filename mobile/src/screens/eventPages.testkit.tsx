import { act, screen } from "@testing-library/react-native";
import { createElement, type ComponentType, type ReactElement } from "react";

import AddEventFromHome from "@/app/(member)/g/[groupId]/(home)/add-event";
import AnnouncementRoute from "@/app/(member)/g/[groupId]/(home)/announcements/[id]";
import AnnouncementsRoute from "@/app/(member)/g/[groupId]/(home)/announcements/index";
import HomeRoute from "@/app/(member)/g/[groupId]/(home)/index";
import EventRoute from "@/app/(member)/g/[groupId]/calendar/[eventId]";
import CancelledRoute from "@/app/(member)/g/[groupId]/calendar/cancelled";
import EditEventRoute from "@/app/(member)/g/[groupId]/calendar/edit/[eventId]";
import CalendarRoute from "@/app/(member)/g/[groupId]/calendar/index";
import NewEventRoute from "@/app/(member)/g/[groupId]/calendar/new";
import SubscribeRoute from "@/app/(member)/subscribe-calendar";
import { ReadError, type Backend } from "@/data/backend";
import type { GroupMembership, Viewer } from "@/data/types";
import { DEMO_GROUPS, SEED_PASSWORD } from "@/demo/seedPeople";
import { GroupContext } from "@/member/GroupContext";
import { activeGroup, backend } from "@/services";
import type { CalendarView } from "@/shared/calendarViewState";
import { COVER_EDGE } from "@/shared/coverPhoto";
import type { EmojiCategory } from "@/ui/reactions/emojiList";
import { EmojiPicker } from "@/ui/reactions/EmojiPicker";

import { AssignSomeone } from "./calendar/AssignSomeone";
import { CoverPhotoCrop } from "./calendar/CoverPhotoCrop";
import { ItemForm } from "./calendar/ItemForm";
import { calendarViewChoice } from "./calendar/savedView";
import { SendMessageForm } from "./calendar/SendMessageForm";
import { shell } from "./eventPages.mocks";
import { drawn, drawnNow } from "./firstRunPages.testkit";

/** Who opens a page: the church admin leads Group A and made every event, Zoe leads Group B, and Henry and Ava hold no permission. */
const PEOPLE = {
  admin: "admin@local.dev",
  zoe: "zoe.dummyfield@example.test",
  ava: "ava.sampleton@example.test",
  henry: "henry.mockingham@example.test",
};
export type Person = keyof typeof PEOPLE;

const event = (last: string) => `e0000000-0000-0000-0000-00000000000${last}`;
export const EVENTS = {
  weekly: event("1"),
  potluck: event("3"),
  retreat: event("5"),
  picnic: event("a"),
  dinner: event("b"),
  canoe: event("c"),
  crafts: event("d"),
  lunch: event("e"),
  cleanup: event("f"),
  cancelled: "e0000000-0000-0000-0000-000000000010",
};
/** The next date of the weekly event, which a move saved on its own leaves alone, and a later one. */
export const WEEKLY_DATE = "2026-12-25T01:00:00.000Z";
export const LUNCH_DATE = "2027-01-06T18:30:00.000Z";
const ANNOUNCEMENT = { a: "a1000000-0000-0000-0000-000000000001", b: "a1000000-0000-0000-0000-000000000002" };
const POTLUCK_DATE = "2027-01-02";
const ITEM = { main: "71000000-0000-0000-0000-000000000011", dessert: "71000000-0000-0000-0000-000000000012" };

export const signedIn = {} as { viewer: Viewer; group: GroupMembership };

/** Signs the person in and puts them in the group. */
export async function signIn(person: Person, groupIndex: 0 | 1) {
  await backend.auth.signInWithPassword({ email: PEOPLE[person], password: SEED_PASSWORD });
  const viewer = (await backend.viewer())!;
  const groups = await backend.memberships(viewer);
  const group = groups.find((g) => g.groupId === DEMO_GROUPS[groupIndex].id)!;
  shell.member = { ...shell.member, viewer, groups };
  Object.assign(signedIn, { viewer, group });
}

export type EventPage = {
  page: () => ReactElement;
  as: Person;
  /** 0 for Group A, 1 for Group B. */
  in: 0 | 1;
  params?: Record<string, string>;
  /** Whether All groups is chosen. */
  all?: boolean;
  view?: CalendarView;
  /** The read the page stands on: it fails to show the failed state, and never answers to show the loading one. */
  read?: keyof Backend;
  /** What that read answers when there is nothing to list. */
  empty?: unknown;
};

const at = (Page: ComponentType) =>
  function page() {
    return createElement(Page);
  };
const PHOTO = { uri: "file:///photo.jpg", width: COVER_EDGE, height: 900 } as never;

const EMOJI: EmojiCategory[] = [{ key: "smileys", name: "Smileys", icon: "😀", emoji: [{ emoji: "😀", name: "grinning face", search: "grinning face" }] }] as never;

/** Every page of Home, Announcements, Calendar and events, with the sheets they open. */
export const EVENT_PAGES: [name: string, page: EventPage][] = [
  ["Home as a member", { page: at(HomeRoute), as: "henry", in: 0, read: "groupHome" }],
  ["Home as a leader", { page: at(HomeRoute), as: "admin", in: 0 }],
  ["Home for all groups", { page: at(HomeRoute), as: "henry", in: 0, all: true, read: "homeDates" }],
  ["Announcements", { page: at(AnnouncementsRoute), as: "henry", in: 0, read: "announcements", empty: [] }],
  ["Announcements as a leader", { page: at(AnnouncementsRoute), as: "admin", in: 0 }],
  ["an announcement", { page: at(AnnouncementRoute), as: "henry", in: 0, params: { id: ANNOUNCEMENT.a }, read: "announcement", empty: null }],
  ["an announcement as a leader", { page: at(AnnouncementRoute), as: "admin", in: 0, params: { id: ANNOUNCEMENT.a }, read: "announcementResponses" }],
  ["Calendar in List", { page: at(CalendarRoute), as: "henry", in: 1, view: "list", read: "upcomingEvents", empty: [] }],
  ["Calendar in Month", { page: at(CalendarRoute), as: "henry", in: 0, view: "month" }],
  ["Calendar in Week", { page: at(CalendarRoute), as: "henry", in: 0, view: "week" }],
  ["Calendar for all groups", { page: at(CalendarRoute), as: "admin", in: 0, all: true, view: "list" }],
  ["Cancelled events", { page: at(CancelledRoute), as: "admin", in: 0, read: "cancelledEvents", empty: [] }],
  ["Subscribe", { page: at(SubscribeRoute), as: "henry", in: 0 }],
  ["Subscribe from an event", { page: at(SubscribeRoute), as: "henry", in: 0, params: { eventId: EVENTS.potluck, eventTitle: "Potluck Dinner" } }],
  ["an event as its host", { page: at(EventRoute), as: "admin", in: 0, params: { eventId: EVENTS.potluck }, read: "event", empty: null }],
  ["an event as a member", { page: at(EventRoute), as: "ava", in: 0, params: { eventId: EVENTS.potluck } }],
  ["a date of a repeating event", { page: at(EventRoute), as: "henry", in: 0, params: { eventId: EVENTS.weekly, occurrence: WEEKLY_DATE } }],
  ["an event with questions", { page: at(EventRoute), as: "henry", in: 1, params: { eventId: EVENTS.dinner } }],
  ["an event with questions as its host", { page: at(EventRoute), as: "zoe", in: 1, params: { eventId: EVENTS.dinner } }],
  ["an event with head counts", { page: at(EventRoute), as: "henry", in: 1, params: { eventId: EVENTS.picnic } }],
  ["a full event", { page: at(EventRoute), as: "henry", in: 1, params: { eventId: EVENTS.canoe } }],
  ["a full event as its host", { page: at(EventRoute), as: "zoe", in: 1, params: { eventId: EVENTS.canoe } }],
  ["an event past its reply-by date", { page: at(EventRoute), as: "henry", in: 0, params: { eventId: EVENTS.crafts } }],
  ["a cancelled event", { page: at(EventRoute), as: "henry", in: 0, params: { eventId: EVENTS.cancelled } }],
  ["a cancelled event as its host", { page: at(EventRoute), as: "admin", in: 0, params: { eventId: EVENTS.cancelled } }],
  ["an event that has ended", { page: at(EventRoute), as: "henry", in: 1, params: { eventId: EVENTS.cleanup } }],
  ["Add event", { page: at(NewEventRoute), as: "admin", in: 0, params: { date: "2026-12-20" }, read: "eventFormSettings" }],
  ["Add event from Home", { page: at(AddEventFromHome), as: "admin", in: 0 }],
  ["Add event without permission", { page: at(NewEventRoute), as: "henry", in: 0 }],
  ["Edit event", { page: at(EditEventRoute), as: "admin", in: 0, params: { eventId: EVENTS.potluck }, read: "eventForEdit", empty: null }],
  ["Edit an event with questions", { page: at(EditEventRoute), as: "zoe", in: 1, params: { eventId: EVENTS.dinner } }],
  ["Edit one date", { page: at(EditEventRoute), as: "admin", in: 0, params: { eventId: EVENTS.weekly, occurrence: WEEKLY_DATE } }],
  ["Make a copy", { page: at(NewEventRoute), as: "admin", in: 0, params: { copy: EVENTS.potluck } }],
  ["Send a message", { page: () => <SendMessageForm groupId={signedIn.group.groupId} eventId={EVENTS.potluck} occurrence={null} />, as: "admin", in: 0, read: "event", empty: null }],
  ["Add item", { page: () => <ItemForm eventId={EVENTS.potluck} date={POTLUCK_DATE} ask={{ form: "item", itemId: null, signUpId: null }} />, as: "admin", in: 0, read: "eventItems", empty: null }],
  ["Edit item", { page: () => <ItemForm eventId={EVENTS.potluck} date={POTLUCK_DATE} ask={{ form: "item", itemId: ITEM.main, signUpId: null }} />, as: "admin", in: 0 }],
  ["Sign up for an item", { page: () => <ItemForm eventId={EVENTS.potluck} date={POTLUCK_DATE} ask={{ form: "signUp", itemId: ITEM.main, signUpId: null }} />, as: "henry", in: 0 }],
  ["Assign someone", { page: () => <AssignSomeone eventId={EVENTS.potluck} date={POTLUCK_DATE} itemId={ITEM.main} />, as: "admin", in: 0, read: "assignChoices" }],
  ["Crop photo", { page: () => <CoverPhotoCrop photo={PHOTO} onSave={() => {}} onClose={() => {}} />, as: "admin", in: 0 }],
  ["the emoji picker", { page: () => <EmojiPicker open onClose={() => {}} onSelect={() => {}} skinTone={0} onSkinToneChange={() => {}} load={async () => EMOJI} />, as: "henry", in: 0 }],
];

export function eventPage(name: string): EventPage {
  return EVENT_PAGES.find(([known]) => known === name)![1];
}

/** The page as its person opens it. */
export async function opened(page: EventPage): Promise<ReactElement> {
  await signIn(page.as, page.in);
  activeGroup.allGroups.set(!!page.all);
  await calendarViewChoice.save(page.view ?? "list");
  shell.params = { groupId: signedIn.group.groupId, ...page.params };
  shell.options = {};
  shell.ids = 0;
  return <GroupContext.Provider value={{ ...signedIn }}>{page.page()}</GroupContext.Provider>;
}

/** Draws the page and waits until nothing it reads changes it any more. */
export async function settled(element: ReactElement): Promise<string> {
  let lines = await drawn(element);
  for (let same = 0; same < 3; ) {
    await act(async () => new Promise((done) => setTimeout(done, 0)));
    const now = drawnNow();
    same = now === lines ? same + 1 : 0;
    lines = now;
  }
  return lines;
}

const spied = (read: keyof Backend) => jest.spyOn(backend as unknown as Record<string, () => Promise<unknown>>, read);

/** Each makes the next reads of the page answer that way, until the mocks are restored. */
export const failing = (read: keyof Backend) => spied(read).mockRejectedValue(new ReadError("ABCD2345"));
export const waiting = (read: keyof Backend) => spied(read).mockReturnValue(new Promise(() => {}));
export const answering = (read: keyof Backend, answer: unknown) => spied(read).mockResolvedValue(answer);

/** A page in each of its states, one after the other, with what it drew. */
export async function eachState(page: EventPage, check: (state: string, lines: string) => void) {
  check("ready", await settled(await opened(page)));
  if (!page.read) return;
  const states: [string, () => jest.SpyInstance][] = [
    ["loading", () => waiting(page.read!)],
    ["failed", () => failing(page.read!)],
  ];
  if (page.empty !== undefined) states.push(["empty", () => answering(page.read!, page.empty)]);
  for (const [state, answer] of states) {
    const element = await opened(page);
    const read = answer();
    check(state, await settled(element));
    read.mockRestore();
  }
}

export const wrote = (write: keyof Backend) => spied(write);
export const inBar = (label: string) => screen.getAllByTestId("toolbar-button").find((button) => button.props.accessibilityLabel === label)!;
