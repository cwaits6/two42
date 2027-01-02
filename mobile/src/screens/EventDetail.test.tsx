import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { createElement, type ComponentType } from "react";
import { ActionSheetIOS, Alert, Linking } from "react-native";

import type { EventDetail as EventDetailRead } from "@/data/backend";
import type { Event, GroupMembership, ReplySummary, RsvpStatus, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { publishReply, replyChanges } from "@/member/replyChanges";
import { backend } from "@/services";
import { CANCELLED_ANSWER, STARTED_EDIT } from "@/shared/cancelled";
import { NO_DETAILS, type AnswerAsks } from "@/shared/answerDetails";
import { NO_COUNTS, type AnswerCounts } from "@/shared/headCounts";
import type { EventQuestion } from "@/shared/questions";

import { leaveCopyNotice } from "./calendar/copyNotice";
import { publishEventChange } from "./calendar/eventChanges";
import { publishMessageSent } from "./calendar/messageSent";
import { EventDetail } from "./EventDetail";

jest.mock("@/services", () => ({ backend: { event: jest.fn(), setReply: jest.fn(), setHouseholdReply: jest.fn(), saveAnswer: jest.fn(), eventChat: jest.fn(), hostNotes: jest.fn(), answerNotices: jest.fn(), changeCancelled: jest.fn(), checkTell: jest.fn(), actAndTell: jest.fn(), eventMessages: jest.fn(), attendeeList: jest.fn(), hostMessagePlace: jest.fn(), locationMap: jest.fn(), eventGettingThere: jest.fn(), eventItems: jest.fn(), itemSignUpCount: jest.fn(), deleteEventItem: jest.fn(), removeItemSignUp: jest.fn(), setMembersAddItems: jest.fn() } }));
jest.mock("expo-crypto", () => ({ randomUUID: () => jest.requireActual("node:crypto").randomUUID() }));
jest.mock("./addToCalendar", () => ({ addToCalendar: jest.fn() }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useFocusEffect: () => {}, useNavigation: () => ({}), useLocalSearchParams: () => ({ groupId: "g1" }) }));
jest.mock("./calendar/EventManage", () => ({ EventManage: (props: object) => mockManage(props) }));

const mockPush = jest.fn();
const mockManage = jest.fn((_props: object) => null);
const readEvent = jest.mocked(backend.event);
const setReply = jest.mocked(backend.setReply);
const setHouseholdReply = jest.mocked(backend.setHouseholdReply);
const saveAnswer = jest.mocked(backend.saveAnswer);
const eventChat = jest.mocked(backend.eventChat);
const eventMessages = jest.mocked(backend.eventMessages);
const hostMessagePlace = jest.mocked(backend.hostMessagePlace);
const hostNotes = jest.mocked(backend.hostNotes);
const gettingThere = jest.mocked(backend.eventGettingThere);
const NO_GETTING_THERE = { parking: null, entrance: null, accessibility: null, contact: null, contactId: null, phone: null };
const eventItems = jest.mocked(backend.eventItems);

const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };

const start = new Date(Date.now() + 48 * 3_600_000).toISOString();
const event = {
  id: "potluck",
  title: "Potluck Dinner",
  start_time: start,
  end_time: null,
  series_id: null,
  series_occurrence_date: null,
  is_rsvp_enabled: true,
  meeting_lead_minutes: 15,
} as Event;
const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(start));

const detail = (mine: EventDetailRead["replies"] extends infer R ? (R extends { mine: infer M } ? M : never) : never): EventDetailRead => ({
  event,
  groupName: "Group A",
  replies: { going: mine === "yes" ? 1 : 0, maybe: 0, goingNames: [], maybeNames: [], mine, household: [] },
  hosts: { maker: null, makerShown: true, coHosts: [] },
  access: { canEdit: false, canDelete: false }, hasDateToCome: true, removed: false,
});

async function show(message?: string) {
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <EventDetail eventId="potluck" occurrence={null} message={message} />
    </GroupContext.Provider>,
  );
  await screen.findByText("Potluck Dinner");
}

beforeEach(() => {
  jest.clearAllMocks();
  replyChanges.set(null);
  eventChat.mockResolvedValue(null);
  eventMessages.mockResolvedValue({ view: "received", rows: [] });
  eventItems.mockResolvedValue(null);
  hostNotes.mockResolvedValue([]);
  gettingThere.mockResolvedValue(NO_GETTING_THERE);
  jest.mocked(backend.locationMap).mockResolvedValue(null);
  jest.mocked(backend.checkTell).mockResolvedValue("ask");
});

describe("how an event repeats", () => {
  const shown = (fields: Partial<Event>) => readEvent.mockResolvedValue({ ...detail(null), event: { ...event, ...fields } as Event });

  it.each([
    ["weekly", 1, "Repeats weekly"],
    ["weekly", 2, "Repeats every 2 weeks"],
    ["monthly", 3, "Repeats every 3 months"],
    ["weekly", 26, "Repeats every 26 weeks"],
    ["weekly", 0, "Repeats weekly"],
  ] as const)("reads %s at %i as %j, under the time", async (recurrence_frequency, recurrence_interval, label) => {
    shown({ recurrence_frequency, recurrence_interval });
    await show();
    const texts = screen.getAllByText(/./).map((node) => String(node.props.children));
    const at = texts.indexOf(label);
    expect(at).toBeGreaterThan(texts.indexOf("Potluck Dinner"));
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("says nothing on an event that doesn't repeat", async () => {
    shown({ recurrence_frequency: null, recurrence_interval: 1 });
    await show();
    expect(screen.queryByText(/^Repeats/)).toBeNull();
  });

  it("keeps Repeats weekly on a date saved on its own", async () => {
    shown({ recurrence_frequency: null, recurrence_interval: 1, series_id: "s1", series_occurrence_date: start });
    await show();
    expect(screen.getByText("Repeats weekly")).toBeTruthy();
  });
});

describe("Make a copy", () => {
  it.each([
    [false, ["Edit event", "Make a copy", "Cancel event", "Delete event", "Close"]],
    [true, ["Edit event", "Cancel event", "Delete event", "Close"]],
  ])("is in the menu unless the date shown was deleted (%s)", async (isDateGone, options) => {
    const { EventManage } = jest.requireActual<{ EventManage: ComponentType<object> }>("./calendar/EventManage");
    mockManage.mockImplementation(((props: object) => createElement(EventManage, props)) as never);
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(() => {});
    readEvent.mockResolvedValue({ ...detail(null), access: { canEdit: true, canDelete: true }, isDateGone });
    jest.mocked(backend.answerNotices).mockResolvedValue(null);
    try {
      await render(
        <GroupContext.Provider value={{ viewer, group: { ...group, permissions: ["calendar"] } }}>
          <EventDetail eventId="potluck" occurrence={null} manage="inline" />
        </GroupContext.Provider>,
      );
      await fireEvent.press(await screen.findByTestId("event-actions"));
      expect(sheet.mock.calls[0][0].options).toEqual(options);
    } finally {
      mockManage.mockImplementation(() => null);
      sheet.mockRestore();
    }
  });
});

describe("an event's chat", () => {
  it("has a row that opens it in the Messages tab", async () => {
    readEvent.mockResolvedValue(detail(null));
    eventChat.mockResolvedValue("c9");
    await show();
    await fireEvent.press(await screen.findByTestId("event-chat"));
    expect(screen.getByText("Event chat")).toBeTruthy();
    expect(eventChat).toHaveBeenCalledWith(viewer, "potluck");
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/c9", { withAnchor: true });
  });

  it("has no row for someone who isn't in it, or when that couldn't be read", async () => {
    readEvent.mockResolvedValue(detail(null));
    await show();
    expect(screen.queryByTestId("event-chat")).toBeNull();
    eventChat.mockRejectedValue(new Error("offline"));
    await act(async () => publishReply({ eventId: "another", date, status: "no" }));
    expect(screen.queryByTestId("event-chat")).toBeNull();
  });

  it("is looked for again once an answer is saved", async () => {
    readEvent.mockResolvedValue(detail(null));
    setReply.mockResolvedValue({ ok: true });
    await show();
    expect(screen.queryByTestId("event-chat")).toBeNull();
    eventChat.mockResolvedValue("c9");
    await fireEvent.press(screen.getByTestId("event-reply-maybe"));
    expect(await screen.findByTestId("event-chat")).toBeTruthy();
  });
});

describe("what's needed", () => {
  const dessert = { id: "i1", name: "Dessert", needed: 2, taken: 0, is_every_date: false, is_own_date: false, is_member_added: false, can_edit: false };
  const list = { can_change: true, is_host: false, repeats: false, members_add_items: false, sees_names: true, my_household: null, items: [dessert], signups: [] };
  const sent = { id: "m1", body: "Bring a chair", sent_at: start, first_name: "Zoe", last_name: "Dummyfield", preferred_name: null, suffix: null, is_own: true, about_names: [] };
  const order = () => screen.getAllByText(/./).map((node) => String(node.props.children));

  it("sits after who's coming and before the messages from hosts, read by the date's answer keys", async () => {
    readEvent.mockResolvedValue({ ...detail("yes"), event: { ...event, id: "x1", series_id: "s1", series_occurrence_date: start } as Event });
    eventItems.mockResolvedValue(list);
    eventMessages.mockResolvedValue({ view: "received", rows: [sent] });
    await show();
    expect(await screen.findByText("What’s needed")).toBeTruthy();
    expect(eventItems).toHaveBeenCalledWith("s1", date);
    await screen.findByText("Messages from hosts");
    const texts = order();
    expect(texts.indexOf("What’s needed")).toBeGreaterThan(texts.indexOf("Are you going?"));
    const coming = texts.findIndex((text) => /^1 going/.test(text));
    expect(coming).toBeGreaterThan(-1);
    expect(texts.indexOf("What’s needed")).toBeGreaterThan(coming);
    expect(texts.indexOf("0 of 2")).toBeLessThan(texts.indexOf("Messages from hosts"));
  });

  it("shows on an event that doesn't ask for RSVPs", async () => {
    readEvent.mockResolvedValue({ ...detail(null), event: { ...event, is_rsvp_enabled: false }, replies: null });
    eventItems.mockResolvedValue(list);
    await show();
    expect(await screen.findByText("What’s needed")).toBeTruthy();
    expect(screen.queryByText("Are you going?")).toBeNull();
    expect(screen.getByLabelText("Sign up, Dessert")).toBeTruthy();
  });

  it("has no section for a member when the list is empty and they can't add to it", async () => {
    readEvent.mockResolvedValue(detail(null));
    eventItems.mockResolvedValue({ ...list, items: [] });
    await show();
    await waitFor(() => expect(eventItems).toHaveBeenCalledWith("potluck", date));
    expect(screen.queryByText("What’s needed")).toBeNull();
  });
});

describe("messages from hosts", () => {
  beforeEach(() => jest.mocked(backend.answerNotices).mockResolvedValue(null));
  const sender = { first_name: "Zoe", last_name: "Dummyfield", preferred_name: null, suffix: null };
  const received = { id: "m1", body: "Bring a chair\nThanks", sent_at: start, ...sender, is_own: false, about_names: ["Sam"] };
  const forHost = (over: Partial<EventDetailRead> = {}) => ({ ...detail(null), access: { canEdit: true, canDelete: false }, ...over });

  it("gives a host the attendee list to download below Send a message, for the date shown, and no print", async () => {
    readEvent.mockResolvedValue(forHost());
    await show();
    const buttons = screen.getAllByRole("button").map((button) => button.props.accessibilityLabel);
    expect(buttons.indexOf("Download attendee list")).toBe(buttons.indexOf("Send a message") + 1);
    expect(screen.queryByText("Print attendee list")).toBeNull();
    jest.mocked(backend.attendeeList).mockReturnValue(new Promise(() => {}));
    await fireEvent.press(screen.getByTestId("event-download-list"));
    expect(backend.attendeeList).toHaveBeenCalledWith("g1", "potluck", date);
  });

  it.each([
    ["a member who is not a host", detail(null)],
    ["a host whose replies couldn't be read", forHost({ replies: "unavailable" })],
    ["a host of an event that takes no RSVPs", forHost({ event: { ...event, is_rsvp_enabled: false }, replies: null })],
    ["a host of a date that is gone", forHost({ isDateGone: true })],
  ])("gives %s no attendee list to download", async (_who, read) => {
    readEvent.mockResolvedValue(read);
    await show();
    expect(screen.queryByTestId("event-download-list")).toBeNull();
  });

  it("shows a member the ones sent to them, and no button", async () => {
    readEvent.mockResolvedValue(detail(null));
    eventMessages.mockResolvedValue({ view: "received", rows: [received] });
    await show();
    expect(await screen.findByText("Messages from hosts")).toBeTruthy();
    expect(screen.getByText("This is for Sam.")).toBeTruthy();
    expect(screen.getByText("Bring a chair\nThanks")).toBeTruthy();
    expect(eventMessages).toHaveBeenCalledWith("potluck", date, false);
    expect(screen.queryByTestId("event-send-message")).toBeNull();
  });

  it("gives a host the button and every message, with who it went to", async () => {
    readEvent.mockResolvedValue(forHost());
    eventMessages.mockResolvedValue({ view: "sent", rows: [{ id: "m1", body: "Hi", sent_at: start, ...sender, choice: "no_reply", people: 1 }] });
    await show();
    expect(await screen.findByText("Sent messages")).toBeTruthy();
    expect(screen.getByText(/^To No reply yet · 1 person · Zoe Dummyfield · /)).toBeTruthy();
    expect(eventMessages).toHaveBeenCalledWith("potluck", date, true);
    expect(screen.getByTestId("event-send-message")).toBeTruthy();
  });

  it("takes the button away when the event stops asking for RSVPs, and keeps the list", async () => {
    readEvent.mockResolvedValue(forHost({ event: { ...event, is_rsvp_enabled: false }, replies: null }));
    eventMessages.mockResolvedValue({ view: "sent", rows: [{ id: "m1", body: "Hi", sent_at: start, ...sender, choice: "going", people: 1 }] });
    await show();
    expect(await screen.findByText("Sent messages")).toBeTruthy();
    expect(screen.queryByTestId("event-send-message")).toBeNull();
  });

  it("has no button on a repeating event whose only date left to show is gone", async () => {
    readEvent.mockResolvedValue(forHost({ isDateGone: true }));
    await show();
    expect(screen.queryByTestId("event-send-message")).toBeNull();
  });

  it("shows the result and the message on a date another host edited while the form was open", async () => {
    const series = { ...event, recurrence_frequency: "weekly" } as Event;
    readEvent.mockResolvedValue(forHost({ event: series }));
    await show();
    readEvent.mockResolvedValue(forHost({ event: { ...event, id: "x1", series_id: "potluck", series_occurrence_date: start } }));
    await act(async () => publishMessageSent({ rootId: "potluck", date, result: { sent: 8, waiting: 0, missed: 0 } }));
    await waitFor(() => expect(eventMessages).toHaveBeenLastCalledWith("x1", date, true));
    expect(screen.getByTestId("event-message-result")).toHaveTextContent("Sent to 8 people.");
  });

  it("shows the result on an event that does not repeat, moved while the form was open", async () => {
    readEvent.mockResolvedValue(forHost());
    await show();
    await act(async () => publishMessageSent({ rootId: "potluck", date: "", result: { sent: 8, waiting: 0, missed: 0 } }));
    expect(screen.getByTestId("event-message-result")).toHaveTextContent("Sent to 8 people.");
  });

  it("keeps the button when the replies couldn't be read, and says when the messages couldn't", async () => {
    readEvent.mockResolvedValue(forHost({ replies: "unavailable" }));
    eventMessages.mockRejectedValue(new Error("offline"));
    await show();
    expect(screen.getByTestId("event-send-message")).toBeTruthy();
    expect(await screen.findByText("Couldn’t load sent messages.")).toBeTruthy();
  });

  it("opens a message's date where it is now", async () => {
    readEvent.mockResolvedValue(detail(null));
    hostMessagePlace.mockResolvedValue({ eventId: "s1", occurrence: "2026-11-19T15:00:00Z" });
    await show("m1");
    expect(hostMessagePlace).toHaveBeenCalledWith("m1");
    expect(readEvent).toHaveBeenCalledTimes(1);
    expect(readEvent).toHaveBeenCalledWith(viewer, "g1", "s1", "2026-11-19T15:00:00Z");
  });

  it.each([
    ["isn't theirs", () => hostMessagePlace.mockResolvedValue(null)],
    ["couldn't be found", () => hostMessagePlace.mockRejectedValue(new Error("offline"))],
  ])("opens the linked date when the message %s", async (_why, answer) => {
    readEvent.mockResolvedValue(detail(null));
    answer();
    await show("m1");
    expect(readEvent).toHaveBeenCalledWith(viewer, "g1", "potluck", null);
  });

  it("says the event is gone when the message's date is", async () => {
    hostMessagePlace.mockResolvedValue({ eventId: null, occurrence: null });
    await render(
      <GroupContext.Provider value={{ viewer, group }}>
        <EventDetail eventId="potluck" occurrence={null} message="m1" />
      </GroupContext.Provider>,
    );
    expect(await screen.findByText("This event isn’t on the calendar any more.")).toBeTruthy();
    expect(readEvent).not.toHaveBeenCalled();
  });
});

describe("an event's hosts", () => {
  const ruth = { id: "u2", first_name: "Ruth", last_name: "Seedly", preferred_name: null, suffix: null, avatar_url: null };
  const isaac = { ...ruth, id: "u3", first_name: "Isaac" };

  it("names the person who made it, then its co-hosts", async () => {
    readEvent.mockResolvedValue({
      ...detail(null),
      hosts: { maker: { id: "u2", person: ruth }, makerShown: true, coHosts: [{ id: "u3", person: isaac }] },
    });
    await show();
    expect(screen.getByText("Hosted by")).toBeTruthy();
    expect(screen.getAllByText(/Seedly$/).map((name) => name.props.children)).toEqual(["Ruth Seedly", "Isaac Seedly"]);
  });

  it("gives a host, and no one else, when to be told about answers, for the whole event", async () => {
    const answerNotices = jest.mocked(backend.answerNotices);
    answerNotices.mockResolvedValue({ choice: "daily", push: true, email: true, repeats: true });
    // Its own RSVPs are off; the choice is for the series, which decides whether there is one.
    const moved = { ...detail(null), event: { ...event, series_id: "s1", is_rsvp_enabled: false } };
    readEvent.mockResolvedValue(moved);
    await show();
    expect(answerNotices).not.toHaveBeenCalled();
    await screen.unmount();
    readEvent.mockResolvedValue({ ...moved, access: { canEdit: true, canDelete: false } });
    await show();
    expect(await screen.findByText("Tell me about answers")).toBeTruthy();
    expect(answerNotices).toHaveBeenCalledWith(viewer, "g1", "s1");
  });

  it("names only the co-hosts, in their order, when the person who made it chose not to show", async () => {
    const ada = { ...ruth, id: "u4", first_name: "Ada" };
    readEvent.mockResolvedValue({
      ...detail(null),
      hosts: { maker: { id: "u2", person: ruth }, makerShown: false, coHosts: [{ id: "u3", person: isaac }, { id: "u4", person: ada }] },
    });
    await show();
    expect(screen.getByText("Hosted by")).toBeTruthy();
    expect(screen.getAllByText(/Seedly$/).map((name) => name.props.children)).toEqual(["Isaac Seedly", "Ada Seedly"]);
  });

  it("shows no Hosted by when the person who made it chose not to show and nobody co-hosts", async () => {
    readEvent.mockResolvedValue({ ...detail(null), hosts: { maker: { id: "u2", person: ruth }, makerShown: false, coHosts: [] } });
    await show();
    expect(screen.queryByText("Hosted by")).toBeNull();
    expect(screen.queryByText("Ruth Seedly")).toBeNull();
  });

  it("shows no Hosted by when no one is on record", async () => {
    readEvent.mockResolvedValue(detail(null));
    await show();
    expect(screen.queryByText("Hosted by")).toBeNull();
    expect(screen.queryByText("Hosts unavailable. Try again later.")).toBeNull();
  });

  it("says so when they couldn't be read", async () => {
    readEvent.mockResolvedValue({ ...detail(null), hosts: "unavailable" });
    await show();
    expect(screen.getByText("Hosts unavailable. Try again later.")).toBeTruthy();
  });

  it("hands what the viewer may do to the event's actions", async () => {
    const access = { canEdit: true, canDelete: false };
    readEvent.mockResolvedValue({ ...detail(null), access });
    await render(
      <GroupContext.Provider value={{ viewer, group }}>
        <EventDetail eventId="potluck" occurrence={null} manage="header" />
      </GroupContext.Provider>,
    );
    await screen.findByText("Potluck Dinner");
    expect(mockManage).toHaveBeenLastCalledWith(expect.objectContaining({ access }));
  });
});

describe("an event's page and replies saved elsewhere", () => {
  it("reads the event again when Home saves a different reply to this date", async () => {
    readEvent.mockResolvedValueOnce(detail(null)).mockResolvedValueOnce(detail("yes"));
    await show();
    expect(screen.queryByText("1 going")).toBeNull();

    await act(async () => publishReply({ eventId: "potluck", date, status: "yes" }));
    await waitFor(() => expect(screen.getByText("1 going")).toBeTruthy());
    expect(readEvent).toHaveBeenCalledTimes(2);
  });

  it("reads the event again when its replies were unavailable and Home saves one to this date", async () => {
    readEvent.mockResolvedValueOnce({ ...detail(null), replies: "unavailable" }).mockResolvedValueOnce(detail("yes"));
    await show();
    expect(screen.getByText("Replies unavailable. Try again later.")).toBeTruthy();

    await act(async () => publishReply({ eventId: "potluck", date, status: "yes" }));
    await waitFor(() => expect(screen.getByText("1 going")).toBeTruthy());
  });

  it("leaves the page alone for a reply to another date or event", async () => {
    readEvent.mockResolvedValue(detail("yes"));
    await show();
    await act(async () => publishReply({ eventId: "potluck", date: "2020-01-01", status: "no" }));
    await act(async () => publishReply({ eventId: "another", date, status: "no" }));
    expect(readEvent).toHaveBeenCalledTimes(1);
  });

  it("reads again for a reply to this date that matches what it shows, so an older read can't land over it", async () => {
    readEvent.mockResolvedValue(detail("yes"));
    await show();
    await act(async () => publishReply({ eventId: "potluck", date, status: "yes" }));
    await waitFor(() => expect(readEvent).toHaveBeenCalledTimes(2));
  });

  it("reads again for a reply saved while its first read is still out", async () => {
    let land: (read: EventDetailRead) => void = () => {};
    readEvent.mockReturnValueOnce(new Promise((resolve) => (land = resolve))).mockResolvedValueOnce(detail("yes"));
    await render(
      <GroupContext.Provider value={{ viewer, group }}>
        <EventDetail eventId="potluck" occurrence={null} />
      </GroupContext.Provider>,
    );
    await act(async () => publishReply({ eventId: "potluck", date, status: "yes" }));
    await act(async () => land(detail(null)));
    await waitFor(() => expect(screen.getByText("1 going")).toBeTruthy());
    expect(readEvent).toHaveBeenCalledTimes(2);
  });

  it("tells Home when a reply is saved here, without reading itself again", async () => {
    readEvent.mockResolvedValue(detail(null));
    setReply.mockResolvedValue({ ok: true });
    await show();
    await fireEvent.press(screen.getByText("Maybe"));
    await waitFor(() => expect(replyChanges.get()).toMatchObject({ eventId: "potluck", date, status: "maybe" }));
    expect(screen.getByText("1 maybe")).toBeTruthy();
    expect(readEvent).toHaveBeenCalledTimes(1);
  });

  it("tells no one when the save is refused", async () => {
    readEvent.mockResolvedValue(detail(null));
    setReply.mockResolvedValue({ ok: false, message: "Couldn't save your reply. Try again." });
    await show();
    await fireEvent.press(screen.getByText("Going"));
    await waitFor(() => expect(setReply).toHaveBeenCalled());
    expect(replyChanges.get()).toBeNull();
  });
});

describe("answering for the household", () => {
  const person = (id: string, first_name: string, status: RsvpStatus | null) => ({
    id,
    first_name,
    last_name: "Mockingham",
    preferred_name: null,
    suffix: null,
    avatar_url: null,
    status,
  });
  /** A read in which the member and their spouse hold these answers, and nobody else has any. */
  const household = (mine: RsvpStatus | null, theirs: RsvpStatus | null): EventDetailRead => {
    const people = [person("spouse", "Chloe", theirs), person("me", "Henry", mine)];
    const named = (status: RsvpStatus) => people.filter((p) => p.status === status);
    const replies: ReplySummary = {
      going: named("yes").length,
      maybe: named("maybe").length,
      goingNames: named("yes"),
      maybeNames: named("maybe"),
      mine,
      household: people,
    };
    return { ...detail(mine), replies };
  };
  const me = { ...viewer, firstName: "Henry", lastName: "Mockingham" } as Viewer;
  const onReplied = jest.fn();
  const open = async (read: EventDetailRead) => {
    readEvent.mockResolvedValue(read);
    setHouseholdReply.mockResolvedValue({ ok: true });
    saveAnswer.mockResolvedValue({ ok: true });
    await render(
      <GroupContext.Provider value={{ viewer: me, group }}>
        <EventDetail eventId="potluck" occurrence={null} onReplied={onReplied} />
      </GroupContext.Provider>,
    );
    await screen.findByText("Potluck Dinner");
  };
  const row = (name: string) => screen.getByRole("checkbox", { name });
  const chosen = () => screen.getAllByRole("checkbox", { checked: true }).map((r) => r.props.accessibilityLabel);
  const answer = (name: string) => screen.getByRole("button", { name });
  const shown = () => screen.queryAllByRole("button", { selected: true }).map((b) => b.props.accessibilityLabel);
  const coming = () => screen.getByTestId("whos-coming");

  it("folds to the household's answers, and reopens with only the member chosen", async () => {
    await open(household("yes", "no"));
    expect(screen.queryByText("Who is this reply for?")).toBeNull();
    await fireEvent.press(answer("Change answer"));
    expect(screen.getByText("Who is this reply for?")).toBeTruthy();
    expect(screen.getAllByRole("checkbox").map((r) => r.props.accessibilityLabel)).toEqual(["You", "Chloe Mockingham"]);
    expect(chosen()).toEqual(["You"]);
    expect(shown()).toEqual(["Going"]);
    expect(screen.getByText("Going: You")).toBeTruthy();
    expect(screen.getByText("Can’t go: Chloe")).toBeTruthy();
  });

  it("shows a spouse's answer when the member has none", async () => {
    await open(household(null, "yes"));
    expect(screen.getByText("Going: Chloe")).toBeTruthy();
    expect(shown()).toEqual([]);
  });

  it("saves one tap for both, and counts and lists both", async () => {
    await open(household(null, null));
    await fireEvent.press(row("Chloe Mockingham"));
    await fireEvent.press(answer("Going"));
    await waitFor(() => expect(screen.getByText("2 going")).toBeTruthy());
    expect(setHouseholdReply).toHaveBeenCalledTimes(1);
    expect(setHouseholdReply).toHaveBeenCalledWith(me, event, ["me", "spouse"], "yes");
    expect(setReply).not.toHaveBeenCalled();
    expect(coming()).toHaveTextContent(/Chloe Mockingham.*Henry Mockingham/);
    expect(screen.getByText("Going: You and Chloe")).toBeTruthy();
    expect(readEvent).toHaveBeenCalledTimes(1);
  });

  it("shows no answer as chosen when theirs differ, and sets the one tapped for both", async () => {
    await open(household("yes", "no"));
    await fireEvent.press(answer("Change answer"));
    await fireEvent.press(row("Chloe Mockingham"));
    expect(shown()).toEqual([]);
    readEvent.mockResolvedValue(household("maybe", "maybe"));
    await fireEvent.press(answer("Maybe"));
    expect(shown()).toEqual(["Maybe"]);
    expect(saveAnswer).not.toHaveBeenCalled();
    await fireEvent.press(answer("Save"));
    await waitFor(() => expect(screen.getByText("Maybe: You and Chloe")).toBeTruthy());
    expect(saveAnswer).toHaveBeenCalledWith(me, event, ["me", "spouse"], "maybe", expect.anything());
    expect(screen.getByTestId("answer-folded")).toBeTruthy();
    expect(screen.getByText("2 maybe")).toBeTruthy();
  });

  it("clears the shown answer for both", async () => {
    await open(household("yes", "yes"));
    await fireEvent.press(answer("Change answer"));
    await fireEvent.press(row("Chloe Mockingham"));
    expect(shown()).toEqual(["Going"]);
    await fireEvent.press(answer("Going"));
    await waitFor(() => expect(screen.queryByTestId("whos-coming")).toBeNull());
    expect(setHouseholdReply).toHaveBeenCalledWith(me, event, ["me", "spouse"], null);
    expect(screen.queryByTestId("household-summary")).toBeNull();
  });

  it("answers for the spouse alone, and tells Home and the List nothing about the member's own answer", async () => {
    await open(household("no", null));
    await fireEvent.press(answer("Change answer"));
    await fireEvent.press(row("You"));
    await fireEvent.press(row("Chloe Mockingham"));
    readEvent.mockResolvedValue(household("no", "yes"));
    await fireEvent.press(answer("Going"));
    await fireEvent.press(answer("Save"));
    await waitFor(() => expect(screen.getByText("Going: Chloe")).toBeTruthy());
    expect(saveAnswer).toHaveBeenCalledWith(me, event, ["spouse"], "yes", expect.anything());
    expect(screen.getByText("Can’t go: You")).toBeTruthy();
    expect(coming()).not.toHaveTextContent(/Henry/);
    expect(replyChanges.get()).toMatchObject({ eventId: "potluck", date });
    expect(replyChanges.get()?.status).toBeUndefined();
    expect(onReplied).not.toHaveBeenCalled();
  });

  it("turns the answers off and says why when nobody is chosen", async () => {
    await open(household("yes", null));
    await fireEvent.press(answer("Change answer"));
    await fireEvent.press(row("You"));
    expect(screen.getByText("Choose who this reply is for.")).toBeTruthy();
    for (const name of ["Going", "Maybe", "Can’t go"]) expect(answer(name)).toBeDisabled();
    expect(shown()).toEqual([]);
    await fireEvent.press(answer("Going"));
    expect(setHouseholdReply).not.toHaveBeenCalled();
  });

  it("changes nothing when the save is refused", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await open(household("yes", "no"));
    saveAnswer.mockResolvedValue({ ok: false, message: "Couldn't save your reply. Try again." });
    await fireEvent.press(answer("Change answer"));
    await fireEvent.press(row("Chloe Mockingham"));
    await fireEvent.press(answer("Maybe"));
    await fireEvent.press(answer("Save"));
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Not saved", "Couldn't save your reply. Try again."));
    expect(screen.getByText("Going: You")).toBeTruthy();
    expect(screen.getByText("Can’t go: Chloe")).toBeTruthy();
    expect(replyChanges.get()).toBeNull();
  });

  it("opens another date with only the member chosen", async () => {
    readEvent.mockResolvedValue(household(null, null));
    const page = (occurrence: string) => (
      <GroupContext.Provider value={{ viewer: me, group }}>
        <EventDetail eventId="potluck" occurrence={occurrence} />
      </GroupContext.Provider>
    );
    const { rerender } = await render(page("2031-11-02T15:00:00Z"));
    await screen.findByText("Potluck Dinner");
    await fireEvent.press(row("Chloe Mockingham"));
    expect(chosen()).toEqual(["You", "Chloe Mockingham"]);
    await rerender(page("2031-11-09T15:00:00Z"));
    await screen.findByText("Potluck Dinner");
    expect(chosen()).toEqual(["You"]);
  });

  it("has no chooser with nobody else to choose, and saves the member's own reply", async () => {
    const alone = household(null, null);
    const replies = alone.replies as ReplySummary;
    await open({ ...alone, replies: { ...replies, household: replies.household.filter((p) => p.id === "me") } });
    setReply.mockResolvedValue({ ok: true });
    expect(screen.queryByText("Who is this reply for?")).toBeNull();
    await fireEvent.press(answer("Going"));
    await waitFor(() => expect(screen.getByText("Going: You")).toBeTruthy());
    expect(setReply).toHaveBeenCalledWith(me, event, "yes");
    expect(setHouseholdReply).not.toHaveBeenCalled();
  });
});

describe("an event that asks for others and childcare", () => {
  const asking = { ...event, ask_head_counts: true, allow_others: true, others_limit: 2, ask_childcare: true } as Event;
  const person = (id: string, first_name: string, relationship: "primary" | "child", status: RsvpStatus | null) => ({
    id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null, avatar_url: null, family_id: "f1", relationship, status,
  });
  const read = (mine: RsvpStatus | null, kid: RsvpStatus | null, own: AnswerCounts = NO_COUNTS, on: Event = asking): EventDetailRead => {
    const people = [person("me", "Henry", "primary", mine), person("kid", "Jack", "child", kid)];
    const going = people.filter((p) => p.status === "yes");
    return {
      event: on,
      groupName: "Group A",
      replies: {
        going: going.length,
        maybe: 0,
        goingNames: going,
        mine,
        household: people,
        headCounts: { totals: { adults: 1, kids: 1, others: 0, childcare_kids: null }, own, sets: [] },
      },
      hosts: { maker: null, makerShown: true, coHosts: [] },
      access: { canEdit: false, canDelete: false }, hasDateToCome: true, removed: false,
    };
  };
  /** `then` is what is stored after a save: opening the fields reads once more before it. */
  const open = async (first: EventDetailRead, then: EventDetailRead = first) => {
    readEvent.mockReset();
    readEvent.mockResolvedValueOnce(first).mockResolvedValueOnce(first).mockResolvedValue(then);
    setHouseholdReply.mockResolvedValue({ ok: true });
    saveAnswer.mockResolvedValue({ ok: true });
    setReply.mockResolvedValue({ ok: true });
    await show();
  };
  const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
  const number = (testID: string) => screen.getByTestId(testID).props.accessibilityValue.text;

  it("opens the fields on Going and saves only on Save, then folds with what was saved", async () => {
    await open(read(null, null), read("yes", null, { others_adults: 1, others_kids: 1, childcare_kids: 1 }));
    expect(screen.queryByTestId("answer-counts")).toBeNull();
    await press("Going");
    expect(await screen.findByTestId("answer-counts")).toBeTruthy();
    await press("Increase Adults");
    await press("Increase Kids");
    await press("Yes");
    expect(saveAnswer).not.toHaveBeenCalled();
    await press("Save");
    expect(saveAnswer).toHaveBeenCalledWith(
      viewer,
      asking,
      ["me"],
      "yes",
      expect.objectContaining({ counts: { others_adults: 1, others_kids: 1, childcare_kids: 1 } }),
    );
    await waitFor(() => expect(screen.getByTestId("answer-folded")).toBeTruthy());
    for (const line of ["Going", "Going: You", "Others coming: 1 adult, 1 kid", "Childcare: 1 kid"]) expect(screen.getByText(line)).toBeTruthy();
    expect(readEvent).toHaveBeenCalledTimes(3);

    await press("Change answer");
    expect([number("others-adults"), number("others-kids"), number("childcare-kids")]).toEqual(["1", "1", "1"]);
  });

  it("stops at the limit and says so", async () => {
    await open(read(null, null));
    await press("Going");
    await press("Increase Adults");
    await press("Increase Adults");
    expect(screen.queryByText("You can bring up to 2 others.")).toBeNull();
    await press("Increase Adults");
    expect(number("others-adults")).toBe("2");
    expect(screen.getByText("You can bring up to 2 others.")).toBeTruthy();
  });

  it("does not save childcare for more kids than are coming", async () => {
    await open(read(null, "yes"));
    await press("Going");
    await press("Yes");
    await press("Increase How many kids?");
    expect(screen.getByText("Enter no more kids than are coming.")).toBeTruthy();
    await press("Save");
    expect(saveAnswer).not.toHaveBeenCalled();
    await press("Increase Kids");
    await press("Save");
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("clears the saved answer at once when it is tapped again", async () => {
    await open(read("yes", null), read(null, null));
    await press("Change answer");
    await press("Going");
    await waitFor(() => expect(setHouseholdReply).toHaveBeenCalledWith(viewer, asking, ["me"], null));
    expect(screen.queryByTestId("answer-folded")).toBeNull();
  });

  it("keeps the draft when the save is refused", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await open(read(null, null));
    saveAnswer.mockResolvedValue({ ok: false, message: "You can bring up to 1 other." });
    await press("Going");
    await press("Increase Adults");
    await press("Save");
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Not saved", "You can bring up to 1 other."));
    expect(number("others-adults")).toBe("1");
    expect(screen.queryByTestId("answer-folded")).toBeNull();
  });

  it("shows a co-host each household's counts, and another member none", async () => {
    const shown = read("yes", null);
    const replies = shown.replies as ReplySummary;
    const set = { family_id: "f1", profile_id: null, others_adults: 1, others_kids: 0, childcare_kids: 0 };
    const counted = { ...shown, replies: { ...replies, headCounts: { ...replies.headCounts!, sets: [set] } } };
    await open(counted);
    const held = screen.queryAllByTestId("household-entry").length;
    await screen.unmount();
    const host = { no: 0, noReply: 0, noNames: [], noReplyNames: [] };
    await open({ ...counted, replies: { ...counted.replies, host }, access: { canEdit: true, canDelete: false } });
    expect([held, screen.getAllByTestId("household-entry").length]).toEqual([0, 1]);
  });

  it("saves in one tap with head counts alone, and reads the totals again", async () => {
    const alone = { ...asking, allow_others: false, ask_childcare: false };
    await open(read(null, null, NO_COUNTS, alone));
    await press("Going");
    await waitFor(() => expect(setHouseholdReply).toHaveBeenCalledWith(viewer, alone, ["me"], "yes"));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await waitFor(() => expect(readEvent).toHaveBeenCalledTimes(2));
  });
});

describe("an event with questions, food needs and a note", () => {
  const meal: EventQuestion = {
    id: "meal", kind: "choice", prompt: "Meal", is_required: true,
    choices: [{ id: "chi", label: "Chicken" }, { id: "veg", label: "Vegetarian" }],
  };
  const bring: EventQuestion = { id: "bring", kind: "short_answer", prompt: "What can you bring?", is_required: true, choices: [] };
  const plain = { ...event, ask_head_counts: false, allow_others: false, others_limit: 1, ask_childcare: false } as Event;
  const withOthers = { ...plain, ask_head_counts: true, allow_others: true, others_limit: 3 } as Event;
  const person = (id: string, first_name: string, status: RsvpStatus | null) => ({
    id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null, avatar_url: null, family_id: "f1", status,
  });
  type Details = NonNullable<ReplySummary["details"]>;
  type Options = { mine?: RsvpStatus | null; theirs?: RsvpStatus | null; on?: Event } & Partial<Omit<Details, "asks">> & Partial<AnswerAsks>;
  const read = ({ mine = null, theirs = null, on = plain, questions = [], foodNeeds = false, ...details }: Options = {}): EventDetailRead => {
    const people = [person("me", "Henry", mine), person("spouse", "Chloe", theirs)];
    const going = people.filter((p) => p.status === "yes");
    return {
      ...detail(mine),
      event: on,
      replies: {
        going: going.length, maybe: 0, goingNames: going, mine, household: people,
        ...(on.ask_head_counts ? { headCounts: { totals: null, own: NO_COUNTS, sets: [] } } : {}),
        details: { asks: { questions, foodNeeds }, own: NO_DETAILS, prefill: null, host: null, writers: [], ...details },
      },
    };
  };
  /** `then` is what is stored after a save; `opens` when fields open before it, which reads the event once more. */
  const open = async (first: EventDetailRead, { then = first, goingPicked = 0, opens = false } = {}) => {
    readEvent.mockReset();
    if (opens) readEvent.mockResolvedValueOnce(first);
    readEvent.mockResolvedValueOnce(first).mockResolvedValue(then);
    for (const save of [setHouseholdReply, setReply, saveAnswer]) save.mockResolvedValue({ ok: true });
    await render(
      <GroupContext.Provider value={{ viewer, group }}>
        <EventDetail eventId="potluck" occurrence={null} goingPicked={goingPicked} />
      </GroupContext.Provider>,
    );
    await screen.findByText("Potluck Dinner");
  };
  const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
  const choose = (name: string) => fireEvent.press(screen.getByRole("checkbox", { name }));
  const sent = () => saveAnswer.mock.calls[0][4];

  it("waits for a required choice, says so, and saves once it is made", async () => {
    await open(read({ questions: [meal] }), { then: read({ mine: "yes", questions: [meal] }), opens: true });
    expect(screen.queryByTestId("answer-details")).toBeNull();
    await press("Going");
    expect(screen.getByText("Meal · Required")).toBeTruthy();
    await press("Save");
    expect(screen.getAllByText("Answer every required question.").length).toBeGreaterThan(0);
    expect(saveAnswer).not.toHaveBeenCalled();
    await press("Chicken");
    expect(screen.queryByText("Answer every required question.")).toBeNull();
    await press("Save");
    expect(saveAnswer).toHaveBeenCalledWith(viewer, plain, ["me"], "yes", expect.anything());
    expect(sent().details._people).toEqual([{ profile_id: "me", choices: [{ question_id: "meal", choice_id: "chi" }] }]);
    await waitFor(() => expect(screen.getByTestId("answer-folded")).toBeTruthy());
  });

  it("opens its fields on the answer as it is stored now, and says so when it can't be read", async () => {
    const note = (text: string) => read({ mine: "yes", own: { ...NO_DETAILS, note: text } });
    await open(note("Old note"));
    readEvent.mockRejectedValueOnce(new Error("offline"));
    await press("Change answer");
    expect(screen.queryByTestId("answer-note")).toBeNull();
    let land: (value: EventDetailRead) => void = () => {};
    readEvent.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    await press("Try again");
    expect(screen.getByLabelText("Loading your answer")).toBeTruthy();
    expect(screen.queryByDisplayValue("Old note")).toBeNull();
    await act(async () => land(note("New note")));
    expect(screen.getByTestId("answer-note").props.value).toBe("New note");
    // Another read, from a change elsewhere on the phone, leaves what is being typed.
    await fireEvent.changeText(screen.getByTestId("answer-note"), "Being typed");
    readEvent.mockResolvedValue(note("Newer note"));
    await act(async () => publishEventChange("marked"));
    expect(screen.getByTestId("answer-note").props.value).toBe("Being typed");
  });

  it("keeps what is being typed, and its Save, when the event stops asking for anything", async () => {
    await open(read({ foodNeeds: true }));
    await press("Going");
    await fireEvent.changeText(screen.getByTestId("answer-note"), "Being typed");
    readEvent.mockResolvedValue(read());
    await act(async () => publishEventChange("marked"));
    expect(screen.queryByLabelText("Food needs or allergies")).toBeNull();
    expect(screen.getByTestId("answer-note").props.value).toBe("Being typed");
    await press("Save");
    expect(saveAnswer).toHaveBeenCalledWith(viewer, plain, ["me"], "yes", expect.anything());
    expect(sent().details._note).toBe("Being typed");
  });

  it("keeps the answers and hosts shown when only they couldn't be read again", async () => {
    await open(read({ mine: "yes" }));
    expect(screen.getByTestId("answer-folded")).toBeTruthy();
    readEvent.mockResolvedValue({ ...read({ mine: "yes" })!, replies: "unavailable", hosts: "unavailable" });
    await act(async () => publishEventChange("marked"));
    expect(screen.getByTestId("answer-folded")).toBeTruthy();
    expect(screen.queryByText(/Replies unavailable/)).toBeNull();
    // The fields wait for a read that brings them.
    await press("Change answer");
    expect(screen.queryByTestId("answer-note")).toBeNull();
    expect(screen.getByText("Replies unavailable. Try again later.")).toBeTruthy();
  });

  it("takes the event away once it is no longer theirs to see", async () => {
    await open(read({ mine: "yes" }));
    readEvent.mockResolvedValue(null);
    await act(async () => publishEventChange("marked"));
    expect(screen.queryByText("Potluck Dinner")).toBeNull();
    expect(screen.getByText("This event isn’t on the calendar any more.")).toBeTruthy();
  });

  it("saves Maybe without a required answer, with the note", async () => {
    await open(read({ questions: [meal, bring] }));
    await press("Maybe");
    expect(screen.queryByText("Meal · Required")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("answer-note"), " Might be late ");
    await press("Save");
    expect(saveAnswer).toHaveBeenCalledWith(viewer, plain, ["me"], "maybe", expect.anything());
    expect(sent().details._note).toBe("Might be late");
  });

  it("asks a named spouse for their own food needs and choice, starting empty, and once for a short answer", async () => {
    const own = { ...NO_DETAILS, foodNeeds: "No dairy", choices: { meal: "veg" }, shortAnswers: { bring: "Salad" } };
    await open(read({ mine: "yes", questions: [meal, bring], foodNeeds: true, own }));
    await press("Change answer");
    await choose("Chloe Mockingham");
    await press("Going");
    expect(screen.getByLabelText("Food needs or allergies: You").props.value).toBe("No dairy");
    expect(screen.getByLabelText("Food needs or allergies: Chloe").props.value).toBe("");
    expect(screen.getByRole("button", { name: "Vegetarian, You" }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByRole("button", { name: "Vegetarian, Chloe" }).props.accessibilityState.selected).toBe(false);
    expect(screen.getAllByLabelText(/^What can you bring/)).toHaveLength(1);
    expect(screen.getAllByText("Leave empty to keep what is saved.")).toHaveLength(2);
    // Whether Chloe already has a choice is only the database's to say.
    await press("Save");
    expect(sent().details._people[1]).toEqual({ profile_id: "spouse", food_needs: "", choices: [{ question_id: "meal", choice_id: null }] });
  });

  it("fills the member's own food needs in from Supper club, and never over a saved one", async () => {
    await open(read({ foodNeeds: true, prefill: "No shellfish" }));
    await press("Going");
    await choose("Chloe Mockingham");
    expect(screen.getByLabelText("Food needs or allergies: You").props.value).toBe("No shellfish");
    expect(screen.getByLabelText("Food needs or allergies: Chloe").props.value).toBe("");
    expect(screen.getByText("Filled in from Supper club. Changes here stay with this event.")).toBeTruthy();
    await screen.unmount();
    await open(read({ mine: "yes", foodNeeds: true, prefill: "No shellfish", own: { ...NO_DETAILS, foodNeeds: "" } }));
    await press("Change answer");
    expect(screen.getByLabelText("Food needs or allergies").props.value).toBe("");
  });

  it("fills food needs in from Supper club again once the answer is cleared", async () => {
    const own = { ...NO_DETAILS, foodNeeds: "No dairy" };
    await open(read({ mine: "yes", foodNeeds: true, own }), { then: read({ foodNeeds: true, prefill: "No shellfish" }), opens: true });
    await press("Change answer");
    await press("Going");
    expect(setHouseholdReply).toHaveBeenCalledWith(viewer, plain, ["me"], null);
    await waitFor(() => expect(readEvent).toHaveBeenCalledTimes(3));
    await press("Going");
    expect((await screen.findByLabelText("Food needs or allergies")).props.value).toBe("No shellfish");
    expect(screen.getByText("Filled in from Supper club. Changes here stay with this event.")).toBeTruthy();
  });

  it("asks for a choice for each of the others coming, no fewer and no more", async () => {
    await open(read({ questions: [meal], on: withOthers }));
    await press("Going");
    await press("Chicken");
    await press("Increase Adults");
    await press("Save");
    expect(screen.getByText("Choose for each of your others coming.")).toBeTruthy();
    await press("Increase Chicken");
    await press("Increase Vegetarian");
    expect(screen.getByText("Choose for no more people than are coming.")).toBeTruthy();
    await press("Save");
    expect(sent()).toMatchObject({ counts: { others_adults: 1 }, details: { _others_choices: [{ choice_id: "chi", people: 1 }, { choice_id: "veg", people: 0 }] } });
  });

  it("asks for a choice for a kid coming as for an adult", async () => {
    await open(read({ questions: [meal], on: withOthers }));
    await press("Going");
    await press("Chicken");
    await press("Increase Kids");
    await press("Save");
    expect(screen.getByText("Choose for each of your others coming.")).toBeTruthy();
    expect(saveAnswer).not.toHaveBeenCalled();
    await press("Increase Vegetarian");
    await press("Save");
    expect(sent()).toMatchObject({
      counts: { others_adults: 0, others_kids: 1 },
      details: { _others_choices: [{ choice_id: "chi", people: 0 }, { choice_id: "veg", people: 1 }] },
    });
  });

  it("shows the refusal a spouse's missing choice gets, reads again and keeps what was typed", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await open(read({ questions: [meal] }));
    saveAnswer.mockResolvedValue({ ok: false, message: "Answer every required question." });
    await choose("Chloe Mockingham");
    await press("Going");
    await press("Chicken, You");
    await fireEvent.changeText(screen.getByTestId("answer-note"), "Running late");
    await press("Save");
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Not saved", "Answer every required question."));
    expect(screen.getByTestId("answer-note").props.value).toBe("Running late");
    expect(readEvent).toHaveBeenCalledTimes(3);
  });

  it("saves in one tap when nothing is asked, folds, and opens the note under Change answer", async () => {
    await open(read(), { then: read({ mine: "yes" }) });
    await press("Going");
    expect(setHouseholdReply).toHaveBeenCalledWith(viewer, plain, ["me"], "yes");
    await waitFor(() => expect(screen.getByTestId("answer-folded")).toBeTruthy());
    await press("Change answer");
    await fireEvent.changeText(await screen.findByTestId("answer-note"), "Late");
    await press("Save");
    expect(saveAnswer).toHaveBeenCalledWith(viewer, plain, ["me"], "yes", expect.objectContaining({ details: expect.objectContaining({ _note: "Late" }) }));
  });

  it("folds for someone who wrote a note on their spouse's answer, and opens with only them and no answer", async () => {
    await open(read({ theirs: "yes", own: { ...NO_DETAILS, note: "Chloe may be late" } }));
    expect(screen.getByTestId("answer-folded")).toBeTruthy();
    await press("Change answer");
    expect(screen.getAllByRole("checkbox", { checked: true }).map((box) => box.props.accessibilityLabel)).toEqual(["You"]);
    expect(screen.queryAllByRole("button", { selected: true })).toEqual([]);
    expect(screen.getByTestId("answer-note").props.value).toBe("Chloe may be late");
    expect(screen.getByTestId("event-save-answer")).toBeDisabled();
  });

  it("goes back to only them under Change answer, after they answered for their spouse", async () => {
    const after = read({ theirs: "yes", foodNeeds: true, own: { ...NO_DETAILS, note: "Chloe may be late" } });
    await open(read({ foodNeeds: true }), { then: after, opens: true });
    await choose("You");
    await choose("Chloe Mockingham");
    await press("Going");
    await fireEvent.changeText(screen.getByTestId("answer-note"), "Chloe may be late");
    await press("Save");
    expect(saveAnswer).toHaveBeenCalledWith(viewer, plain, ["spouse"], "yes", expect.anything());
    await waitFor(() => expect(screen.getByTestId("answer-folded")).toBeTruthy());
    await press("Change answer");
    expect(screen.getAllByRole("checkbox", { checked: true }).map((box) => box.props.accessibilityLabel)).toEqual(["You"]);
  });

  it("opens a quick Going picked for the member alone, with no counts asked or sent, and saves nothing itself", async () => {
    await open(read({ questions: [meal], on: withOthers }), { goingPicked: 1 });
    expect(screen.getByTestId("event-reply-yes").props.accessibilityState.selected).toBe(true);
    expect(screen.getByRole("checkbox", { name: "You" })).toBeChecked();
    expect(screen.queryByTestId("answer-counts")).toBeNull();
    expect(saveAnswer).not.toHaveBeenCalled();
    await press("Chicken");
    await press("Save");
    expect(sent().counts).toBeUndefined();
    expect(sent().details).not.toHaveProperty("_others_choices");
  });

  const at = (eventId: string, goingPicked: number) => (
    <GroupContext.Provider value={{ viewer, group }}>
      <EventDetail eventId={eventId} occurrence={null} goingPicked={goingPicked} />
    </GroupContext.Provider>
  );
  const goingShown = () => screen.getByTestId("event-reply-yes").props.accessibilityState.selected as boolean;

  it("picks Going when a quick Going reaches an event that is already open, folded or not", async () => {
    await open(read({ questions: [meal] }));
    expect(goingShown()).toBe(false);
    await screen.rerender(at("potluck", 1));
    expect(goingShown()).toBe(true);
    expect(screen.getByTestId("answer-details")).toBeTruthy();
    await screen.unmount();

    await open(read({ theirs: "yes", questions: [meal], own: { ...NO_DETAILS, note: "Chloe may be late" } }));
    expect(screen.getByTestId("answer-folded")).toBeTruthy();
    await screen.rerender(at("potluck", 2));
    expect(goingShown()).toBe(true);
    // The one after it starts over too, for the member alone.
    await choose("Chloe Mockingham");
    await press("Maybe");
    await screen.rerender(at("potluck", 3));
    expect(goingShown()).toBe(true);
    expect(screen.getByRole("checkbox", { name: "Chloe Mockingham" })).not.toBeChecked();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("picks Going for another event after an answer to the first was saved", async () => {
    await open(read({ questions: [meal] }), { then: read({ mine: "yes", questions: [meal] }), goingPicked: 1 });
    await press("Chicken");
    await press("Save");
    await waitFor(() => expect(screen.getByTestId("answer-folded")).toBeTruthy());
    readEvent.mockResolvedValue(read({ questions: [meal], on: { ...plain, id: "picnic", title: "Picnic" } as Event }));
    await screen.rerender(at("picnic", 1));
    await screen.findByText("Picnic");
    expect(goingShown()).toBe(true);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("ignores a quick Going from someone already going", async () => {
    await open(read({ mine: "yes", questions: [meal] }), { goingPicked: 1 });
    expect(screen.getByTestId("answer-folded")).toBeTruthy();
  });

  it("shows a host the choice counts, each note under its writer, and who gave no answer", async () => {
    const host = {
      notes: [{ profile_id: "me", note: "We may be late" }],
      shortAnswers: [],
      choices: [{ profile_id: "me", question_id: "meal", choice_id: "chi" }],
      foodNeeds: [{ profile_id: "spouse", food_needs: "No nuts" }],
      totals: [{ choice_id: "chi", people: 2 }],
      others: [{ family_id: "f1", profile_id: null, choice_id: "chi", people: 1 }],
    };
    const shown = read({ mine: "yes", theirs: "yes", questions: [meal], foodNeeds: true, on: withOthers, host, writers: [person("me", "Henry", "yes")] });
    const replies = shown.replies as ReplySummary;
    const set = { family_id: "f1", profile_id: null, others_adults: 1, others_kids: 0, childcare_kids: 0 };
    const hosted = {
      ...shown,
      replies: { ...replies, headCounts: { totals: null, own: NO_COUNTS, sets: [set] }, host: { no: 0, noReply: 0, noNames: [], noReplyNames: [] } },
    };
    readEvent.mockReset();
    readEvent.mockResolvedValue(hosted);
    await render(
      <GroupContext.Provider value={{ viewer: { ...viewer, firstName: "Henry", lastName: "Mockingham" } as Viewer, group }}>
        <EventDetail eventId="potluck" occurrence={null} />
      </GroupContext.Provider>,
    );
    await screen.findByText("Potluck Dinner");
    for (const line of [
      "Others coming: 1 adult · Others coming: 1 Chicken",
      "Chicken 2",
      "Henry Mockingham: We may be late",
      "Henry Mockingham: Chicken",
      "Chloe Mockingham: No answer",
      "Chloe Mockingham: No nuts",
    ]) {
      expect(screen.getByText(line)).toBeTruthy();
    }
    expect(screen.getAllByTestId("said-entry")).toHaveLength(1);
  });

  it("shows no one but a host what anyone said", async () => {
    await open(read({ mine: "yes", theirs: "yes", questions: [meal], foodNeeds: true }));
    expect(screen.queryByTestId("notes-and-answers")).toBeNull();
    expect(screen.queryByTestId("food-needs")).toBeNull();
  });
});

describe("an event with a spot limit", () => {
  const canoe = { ...event, spot_limit: 3, reply_by: null } as Event;
  const read = (mine: RsvpStatus | null, position: number | null, on: Event = canoe): EventDetailRead => {
    const base = detail(mine);
    const key = { event_id: "potluck", occurrence_date: date };
    return {
      ...base,
      event: on,
      replies: {
        ...(base.replies as ReplySummary),
        going: 3,
        waitingIds: position === null ? [] : ["me"],
        spots: {
          spots: [{ ...key, taken: 3, waiting: position ?? 0 }],
          positions: position === null ? [] : [{ ...key, profile_id: "me", first_name: "Henry", position, from_series: false }],
          hostedIds: [],
        },
      },
    };
  };

  it("shows a Going as saving until the page is read again, then its place, and never as going", async () => {
    let land: (value: EventDetailRead) => void = () => {};
    readEvent.mockResolvedValueOnce(read(null, null)).mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    setReply.mockResolvedValue({ ok: true });
    await show();
    // The press settles only once the read lands.
    const pressed = fireEvent.press(screen.getByText("Going"));
    await waitFor(() => expect(readEvent).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("event-reply-yes").props.accessibilityState.busy).toBe(true);
    await act(async () => land(read("yes", 1)));
    await pressed;
    expect(screen.getByText("You’re number 1 on the waiting list.")).toBeTruthy();
    expect(screen.queryByText("You’re going.")).toBeNull();
    expect(readEvent).toHaveBeenCalledTimes(2);
  });

  it("reads the page again when replies closed while it was open", async () => {
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const message = "Replies are closed for this date. You can still change to Can't go.";
    readEvent
      .mockResolvedValueOnce(read(null, null))
      .mockResolvedValue(read(null, null, { ...canoe, reply_by: "2020-01-01T00:00:00Z" } as Event));
    setReply.mockResolvedValue({ ok: false, message });
    await show();
    await fireEvent.press(screen.getByText("Going"));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Not saved", message));
    await waitFor(() => expect(screen.getByText(/^Replies closed on /)).toBeTruthy());
  });
});

describe("the hosts' notes", () => {
  const note = { id: "n1", note: "Park behind.", told_at: "2026-11-02T15:00:00Z", first_name: "Zoe", last_name: "Dummyfield", preferred_name: null, suffix: null };
  const showIt = async (read: EventDetailRead) => {
    readEvent.mockReset();
    readEvent.mockResolvedValue(read);
    await render(
      <GroupContext.Provider value={{ viewer, group }}>
        <EventDetail eventId="potluck" occurrence={null} />
      </GroupContext.Provider>,
    );
    await screen.findByText("Potluck Dinner");
    await act(async () => {});
  };

  it.each([
    ["on", event],
    ["cancelled", { ...event, event_cancelled_at: "2026-11-01T00:00:00Z" } as Event],
  ])("are above the rest of the page while the event is %s", async (_, shown) => {
    hostNotes.mockResolvedValue([note]);
    await showIt({ ...detail("yes"), event: { ...shown, description: "Bring a dish." } });
    const page = JSON.stringify(screen.toJSON());
    const at = (text: string) => page.indexOf(text);
    expect(at("Park behind.")).toBeGreaterThan(at("Potluck Dinner"));
    expect(at("Park behind.")).toBeLessThan(at("ABOUT THIS EVENT"));
    expect(hostNotes).toHaveBeenCalledWith(viewer, { eventId: "potluck", date }, false);
  });

  it("include those about the whole event only while a repeating event is open without a date", async () => {
    const show = async (occurrence: string | null) => {
      hostNotes.mockClear();
      readEvent.mockReset();
      readEvent.mockResolvedValue({ ...detail("yes"), event: { ...event, recurrence_frequency: "weekly" } as Event });
      const page = await render(
        <GroupContext.Provider value={{ viewer, group }}>
          <EventDetail eventId="potluck" occurrence={occurrence} />
        </GroupContext.Provider>,
      );
      await screen.findByText("Potluck Dinner");
      await act(async () => {});
      const asked = hostNotes.mock.calls.map((call) => call[2]);
      await page.unmount();
      return asked;
    };
    expect(await show(null)).toEqual([true]);
    expect(await show(event.start_time)).toEqual([false]);
  });

  it("say when they couldn't be read, with the rest of the page still there", async () => {
    hostNotes.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([note]);
    await showIt(detail("yes"));
    expect(screen.getByText("Couldn’t load notes from hosts.")).toBeTruthy();
    expect(screen.getByText("Are you going?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("Park behind.")).toBeTruthy();
  });
});

describe("a cancelled event's page", () => {
  const leader = { ...group, isLeader: true };
  const cancelledEvent = { ...event, event_cancelled_at: "2026-11-01T00:00:00Z", meeting_url: "https://example.zoom.us/j/1" } as Event;
  const read = (over: Partial<EventDetailRead> = {}): EventDetailRead => ({ ...detail("yes"), event: cancelledEvent, ...over });
  const change = jest.mocked(backend.changeCancelled);
  const showTo = async (shown: GroupMembership, first: EventDetailRead) => {
    readEvent.mockReset();
    readEvent.mockResolvedValue(first);
    await render(
      <GroupContext.Provider value={{ viewer, group: shown }}>
        <EventDetail eventId="potluck" occurrence={null} />
      </GroupContext.Provider>,
    );
    await screen.findByText("Potluck Dinner");
  };
  const acted = jest.mocked(backend.actAndTell);
  const press = async (id: "event-restore" | "tell-confirm" | "tell-keep") => {
    await fireEvent.press(screen.getByTestId(id));
    await act(async () => {});
  };
  afterEach(() => jest.restoreAllMocks());

  it("says so, keeps who's coming, and offers no answer, Join or Add to calendar", async () => {
    await showTo(group, read({ event: { ...cancelledEvent, start_time: new Date(Date.now() + 60_000).toISOString() } }));
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText("This event is cancelled.")).toBeTruthy();
    expect(screen.getByText(/^1 going/)).toBeTruthy();
    expect(screen.queryByText("Are you going?")).toBeNull();
    expect(screen.queryByText(/ONLINE MEETING/)).toBeNull();
    expect(screen.queryByText("Add to calendar")).toBeNull();
    expect(screen.getByTestId("event-subscribe")).toBeTruthy();
  });

  it("says when its answers couldn't be read, beside what a host can still do", async () => {
    await showTo(leader, read({ replies: "unavailable" }));
    expect(screen.getByText("This event is cancelled.")).toBeTruthy();
    expect(screen.getByText("Replies unavailable. Try again later.")).toBeTruthy();
    expect(screen.getByTestId("event-restore")).toBeTruthy();
  });

  it("keeps Send a message for a host and the messages for everyone they went to", async () => {
    const row = { id: "m1", body: "Come at 10 anyway.", sent_at: start, first_name: "Zoe", last_name: null, preferred_name: null, suffix: null };
    eventMessages.mockResolvedValue({ view: "sent", rows: [{ ...row, choice: "going", people: 1 }] });
    await showTo(leader, read({ access: { canEdit: true, canDelete: false } }));
    expect(screen.getByTestId("event-send-message")).toBeTruthy();
    expect(screen.getByTestId("event-download-list")).toBeTruthy();
    expect(await screen.findByText("Sent messages")).toBeTruthy();
    await screen.unmount();
    await showTo(leader, read({ access: { canEdit: true, canDelete: false }, replies: "unavailable" }));
    expect(screen.getByTestId("event-send-message")).toBeTruthy();
    await screen.unmount();
    eventMessages.mockResolvedValue({ view: "received", rows: [{ ...row, is_own: true, about_names: [] }] });
    await showTo(group, read());
    expect(await screen.findByText("Come at 10 anyway.")).toBeTruthy();
    expect(screen.queryByTestId("event-send-message")).toBeNull();
  });

  it("offers Restore to a host only, and only while it can be restored", async () => {
    await showTo(group, read());
    expect(screen.queryByTestId("event-restore")).toBeNull();
    await screen.unmount();
    await showTo(group, read({ access: { canEdit: true, canDelete: false } }));
    expect(screen.getByLabelText("Restore event")).toBeTruthy();
    await screen.unmount();
    await showTo(leader, read({ hasDateToCome: false }));
    expect(screen.queryByTestId("event-restore")).toBeNull();
    expect(screen.getByTestId("event-remove")).toBeTruthy();
  });

  it("restores after a confirmation and tells people, then shows the event as on", async () => {
    await showTo(leader, read());
    acted.mockResolvedValue({ ok: true, missed: false });
    readEvent.mockResolvedValue(detail("yes"));
    await press("event-restore");
    expect(screen.getByText("Restore this event?")).toBeTruthy();
    expect(screen.queryByText(/Nobody is told/)).toBeNull();
    await fireEvent.changeText(screen.getByTestId("tell-note"), "The hall is free again.");
    await press("tell-confirm");
    expect(acted).toHaveBeenCalledWith(
      viewer,
      { action: "restore", eventId: "potluck", date: null },
      { note: "The hall is free again.", requestId: expect.any(String) },
      "Couldn't restore the event. Try again.",
    );
    expect(change).not.toHaveBeenCalled();
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
    expect(screen.getByText("Event restored.")).toBeTruthy();
    expect(screen.queryByText("This event is cancelled.")).toBeNull();
    expect(screen.getByText("Are you going?")).toBeTruthy();
  });

  it("says when some people weren't told, once the question has closed", async () => {
    await showTo(leader, read());
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    acted.mockResolvedValue({ ok: true, missed: true });
    await press("event-restore");
    let sheet: ReturnType<typeof screen.getByTestId> | null = screen.getByTestId("tell-sheet");
    while (sheet && !sheet.props.onDismiss) sheet = sheet.parent;
    const dismissed = sheet?.props.onDismiss as () => void;
    await press("tell-confirm");
    await act(async () => dismissed());
    expect(alert).toHaveBeenCalledWith("Done, but some people weren’t told.");
    expect(screen.getByText("Event restored.")).toBeTruthy();
  });

  it("restores as before when nobody is told", async () => {
    await showTo(leader, read());
    change.mockResolvedValue({ ok: true });
    await press("event-restore");
    await fireEvent(screen.getByTestId("tell-switch"), "valueChange", false);
    await press("tell-confirm");
    expect(change).toHaveBeenCalledWith(viewer, "restore", { eventId: "potluck", date, target: "event" });
    expect(acted).not.toHaveBeenCalled();
  });

  it("asks nothing of the server when the question is declined, and says why a restore failed", async () => {
    await showTo(leader, read());
    await press("event-restore");
    await press("tell-keep");
    expect(change).not.toHaveBeenCalled();
    expect(acted).not.toHaveBeenCalled();
    acted.mockResolvedValue({ ok: false, message: STARTED_EDIT });
    await press("event-restore");
    await press("tell-confirm");
    expect(screen.getByTestId("tell-failure")).toHaveTextContent(STARTED_EDIT);
    await press("tell-keep");
    expect(screen.getByText("This event is cancelled.")).toBeTruthy();
  });

  it("takes it off the reader's own calendar from an alert with no choice to tell", async () => {
    await showTo(group, read());
    change.mockResolvedValue({ ok: true });
    jest.spyOn(Alert, "alert").mockImplementation((_title, _text, buttons) => buttons?.find((b) => b.text === "Remove")?.onPress?.());
    await fireEvent.press(screen.getByTestId("event-remove"));
    await waitFor(() => expect(change).toHaveBeenCalledWith(viewer, "remove", { eventId: "potluck", date, target: "event" }));
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
    expect(backend.checkTell).not.toHaveBeenCalled();
  });

  it("says that the reader removed it in place of the action", async () => {
    await showTo(group, read({ removed: true }));
    expect(screen.getByText("You removed this from your calendar.")).toBeTruthy();
    expect(screen.queryByTestId("event-remove")).toBeNull();
  });

  it("speaks of the date when one date is cancelled", async () => {
    const on = { ...event, recurrence_frequency: "weekly", is_cancelled: true, date_cancelled_at: "2026-11-01T00:00:00Z" } as Event;
    await showTo(leader, read({ event: on }));
    expect(screen.getByText("This date is cancelled.")).toBeTruthy();
    expect(screen.getByLabelText("Restore this date")).toBeTruthy();
  });

  it("is read again when an answer is refused because it was cancelled since", async () => {
    await showTo(group, detail(null));
    setReply.mockResolvedValue({ ok: false, message: CANCELLED_ANSWER });
    readEvent.mockResolvedValue(read());
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await fireEvent.press(screen.getByTestId("event-reply-maybe"));
    expect(alert).toHaveBeenCalledWith("Not saved", CANCELLED_ANSWER);
    expect(await screen.findByText("This event is cancelled.")).toBeTruthy();
  });
});

describe("the Where card", () => {
  const ADDRESS = "200 Oak St, Springfield, IL 62701, USA";
  const locationMap = jest.mocked(backend.locationMap);
  /** The map is hidden from VoiceOver, so a query has to ask for hidden elements to find it. */
  const map = () => screen.queryByTestId("event-map", { includeHiddenElements: true });
  const at = (over: Partial<Event> = {}, location = ADDRESS): EventDetailRead => ({ ...detail(null), event: { ...event, location, ...over } as Event });
  async function open(read: EventDetailRead) {
    readEvent.mockResolvedValue(read);
    await show();
    await fireEvent(screen.getByTestId("event-map-measure"), "layout", { nativeEvent: { layout: { width: 320, height: 0 } } });
    await act(async () => {});
  }
  afterEach(() => jest.restoreAllMocks());

  it("shows the map between the location and Directions, to a member who is not a host", async () => {
    locationMap.mockResolvedValue("AQID");
    await open(at());
    expect(locationMap).toHaveBeenCalledWith(ADDRESS, expect.objectContaining({ width: 320, height: 140 }));
    const order = JSON.stringify(screen.toJSON());
    const [text, picture, button] = [order.indexOf(ADDRESS), order.indexOf('"testID":"event-map"'), order.indexOf("Directions")];
    expect(text).toBeGreaterThan(-1);
    expect(picture).toBeGreaterThan(text);
    expect(button).toBeGreaterThan(picture);
  });

  it("opens Apple Maps at the same address from the map as from Directions", async () => {
    locationMap.mockResolvedValue("AQID");
    const opened = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await open(at());
    await fireEvent.press(map()!);
    await fireEvent.press(screen.getByLabelText("Directions"));
    expect(opened).toHaveBeenCalledTimes(2);
    expect(opened.mock.calls[0][0]).toBe(`https://maps.apple.com/?q=${encodeURIComponent(ADDRESS)}`);
    expect(opened.mock.calls[1][0]).toBe(opened.mock.calls[0][0]);
  });

  it.each([
    ["text that is not an address", () => Promise.resolve(null)],
    ["no network", () => Promise.reject(new Error("offline"))],
  ])("keeps the location and Directions, with no map and no error, for %s", async (_name, answer) => {
    locationMap.mockImplementation(answer);
    await open(at({}, "Room 242"));
    expect(screen.getByText("Room 242")).toBeTruthy();
    expect(screen.getByLabelText("Directions")).toBeTruthy();
    expect(map()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["a cancelled event", { event_cancelled_at: "2026-11-01T00:00:00Z" }],
    ["a cancelled date", { recurrence_frequency: "weekly", is_cancelled: true, date_cancelled_at: "2026-11-01T00:00:00Z" }],
    ["a past date", { start_time: "2026-01-06T23:00:00Z" }],
  ] as [string, Partial<Event>][])("shows the map on %s", async (_name, over) => {
    locationMap.mockResolvedValue("AQID");
    await open(at(over));
    expect(map()).toBeTruthy();
  });

  it("reads to VoiceOver as the location and the Directions button", async () => {
    locationMap.mockResolvedValue("AQID");
    await open(at());
    expect(screen.queryByTestId("event-map")).toBeNull();
    expect(screen.getByText(ADDRESS)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Directions" })).toBeTruthy();
  });
});

describe("Getting there on an event's page", () => {
  const ann = { id: "p1", first_name: "Ann", last_name: "Sampleton", preferred_name: null, suffix: null };
  const filled = { parking: "Lot B", entrance: "Side door", accessibility: null, contact: ann, contactId: "p1", phone: null };
  const tree = () => JSON.stringify(screen.toJSON());
  const before = (first: string, second: string) => tree().indexOf(first) > 0 && tree().indexOf(first) < tree().indexOf(second);

  it("shows the fields that have a value directly above Are you going?, read for the event and the date shown", async () => {
    readEvent.mockResolvedValue(detail(null));
    gettingThere.mockResolvedValue(filled);
    await show();
    expect(await screen.findByText("Getting there")).toBeTruthy();
    expect(gettingThere).toHaveBeenCalledWith(viewer, "g1", "potluck", date);
    expect(screen.getByText("Lot B")).toBeTruthy();
    expect(screen.getByText("Side door")).toBeTruthy();
    expect(screen.queryByText("ACCESSIBILITY")).toBeNull();
    expect(screen.getByText("Ann Sampleton")).toBeTruthy();
    expect(screen.queryByLabelText("Call")).toBeNull();
    expect(screen.queryByLabelText("Text")).toBeNull();
    expect(before('"getting-there"', "Are you going?")).toBe(true);
  });

  it("reads a date of a series from the series", async () => {
    const moved = { ...event, id: "d1", series_id: "study", series_occurrence_date: start };
    readEvent.mockResolvedValue({ ...detail(null), event: moved });
    await show();
    expect(gettingThere).toHaveBeenCalledWith(viewer, "g1", "study", date);
  });

  it("shows nothing when the event has none of them, or they couldn't be read", async () => {
    readEvent.mockResolvedValue(detail(null));
    await show();
    expect(gettingThere).toHaveBeenCalled();
    expect(screen.queryByText("Getting there")).toBeNull();
    await screen.unmount();
    gettingThere.mockRejectedValue(new Error("read failed"));
    await show();
    expect(screen.queryByText("Getting there")).toBeNull();
    expect(screen.getByText("Are you going?")).toBeTruthy();
  });

  it("shows the number it was given, with Call and Text", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    readEvent.mockResolvedValue(detail("yes"));
    gettingThere.mockResolvedValue({ ...filled, phone: "+15555550142" });
    await show();
    expect(await screen.findByTestId("getting-there-phone")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Call"));
    await fireEvent.press(screen.getByLabelText("Text"));
    expect(open.mock.calls).toEqual([["tel:+15555550142"], ["sms:+15555550142"]]);
    open.mockRestore();
  });

  it("is read again once an answer is saved, which can be what gives the number", async () => {
    readEvent.mockResolvedValue(detail(null));
    gettingThere.mockResolvedValue(filled);
    setReply.mockResolvedValue({ ok: true });
    await show();
    await screen.findByText("Getting there");
    gettingThere.mockResolvedValue({ ...filled, phone: "+15555550142" });
    await fireEvent.press(screen.getByTestId("event-reply-yes"));
    expect(await screen.findByLabelText("Call")).toBeTruthy();
  });

  it("is directly after Hosted by on an event that asks for no RSVPs", async () => {
    readEvent.mockResolvedValue({
      ...detail(null),
      event: { ...event, is_rsvp_enabled: false, location: "Room 242" },
      replies: null,
      hosts: { maker: { id: "p1", person: { ...ann, avatar_url: null } }, makerShown: true, coHosts: [] },
    });
    gettingThere.mockResolvedValue({ ...filled, contact: null, contactId: null });
    await show();
    await screen.findByText("Getting there");
    expect(before('"hosted-by"', '"getting-there"')).toBe(true);
    expect(before('"getting-there"', "WHERE")).toBe(true);
  });
});

it("says once what a copy's save couldn't store", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  readEvent.mockResolvedValue(detail(null));
  leaveCopyNotice("potluck", "Event added, but not everything was copied. Check the event's page.");
  await show();
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledWith("Event added, but not everything was copied. Check the event’s page.", undefined, [{ text: "OK" }]);
  await screen.unmount();
  await show();
  expect(alert).toHaveBeenCalledTimes(1);
});
