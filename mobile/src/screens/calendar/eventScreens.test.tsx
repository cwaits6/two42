import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { ActionSheetIOS, Alert, Platform } from "react-native";

import { NOT_CANCELLED } from "@/data/cancelledEvents";
import { ReadError } from "@/data/backend";
import type { EditableEvent } from "@/data/eventColumns";
import type { EventDetail } from "@/data/backend";
import type { Event, GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { SHOW_ATTENDEES_HELP } from "@/shared/attendees";
import { SHOW_AS_HOST_HELP, SHOW_AS_HOST_LABEL, WHOLE_EVENT_LINE, type CoHost } from "@/shared/coHosts";
import type { EventItemList } from "@/shared/eventItems";
import type { EventQuestion } from "@/shared/questions";
import { CANCELLED_EDIT } from "@/shared/cancelled";

import { cropToJpeg, pickPhoto } from "@/screens/pickPhoto";

import { EventFormScreen } from "./EventForm";
import { takeCopyNotice } from "./copyNotice";
import { editHref, EventManage } from "./EventManage";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockReplace = jest.fn();
let mockFocused = true;
let mockGroups: GroupMembership[] = [];

jest.mock("expo-router", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  const button = ({ children, onPress, disabled }: { children: string; onPress: () => void; disabled?: boolean }) => (
    <Pressable accessibilityRole="button" accessibilityLabel={children} disabled={disabled} onPress={onPress}>
      <Text>{children}</Text>
    </Pressable>
  );
  const Toolbar = Object.assign(({ children }: { children: unknown }) => children, {
    Button: button,
    Menu: ({ children }: { children: unknown }) => children,
    MenuAction: button,
  });
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: mockDismissTo, replace: mockReplace }),
    useNavigation: () => ({ setOptions: jest.fn(), isFocused: () => mockFocused }),
    useLocalSearchParams: () => ({ groupId: "g1" }),
    useIsFocused: () => true,
  };
});
jest.mock("expo-crypto", () => ({ randomUUID: () => jest.requireActual("node:crypto").randomUUID() }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/screens/pickPhoto", () => ({ pickPhoto: jest.fn(), cropToJpeg: jest.fn() }));
jest.mock("@expo/ui/community/datetime-picker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View {...props} /> };
});
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups }) }));
jest.mock("@/services", () => ({
  backend: {
    eventFormSettings: jest.fn(),
    eventForEdit: jest.fn(),
    eventQuestions: jest.fn(),
    saveEventQuestions: jest.fn(),
    deleteEventQuestion: jest.fn(),
    addEvent: jest.fn(),
    saveEvent: jest.fn(),
    saveEventDate: jest.fn(),
    cancelEventDate: jest.fn(),
    cancelMovedDate: jest.fn(),
    deleteEvent: jest.fn(),
    eventAccess: jest.fn(),
    editIsCancelled: jest.fn(),
    eventHosts: jest.fn(),
    coHostCandidates: jest.fn(),
    addCoHost: jest.fn(),
    removeCoHost: jest.fn(),
    messagesEnabled: jest.fn(),
    checkTell: jest.fn(),
    actAndTell: jest.fn(),
    suggestLocations: jest.fn(),
    locationAddress: jest.fn(),
    eventGettingThere: jest.fn(),
    eventContactChoices: jest.fn(),
    saveGettingThere: jest.fn(),
    saveCoverPhoto: jest.fn(),
    describeCoverPhoto: jest.fn(),
    removeCoverPhoto: jest.fn(),
    event: jest.fn(),
    eventItems: jest.fn(),
    coverFile: jest.fn(),
    addEventItem: jest.fn(),
    setMembersAddItems: jest.fn(),
  },
}));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const member: GroupMembership = { groupId: "g1", name: "Tuesday group", isLeader: false, permissions: [], color: "#B85C38" };
const leader = { ...member, isLeader: true };
const manager = { ...member, permissions: ["calendar"] };

const series = {
  id: "s1",
  group_id: "g1",
  title: "Weekly study",
  description: null,
  location: null,
  start_time: "2027-03-04T01:00:00.000Z",
  end_time: "2027-03-04T02:30:00.000Z",
  calendar_id: "cal1",
  is_rsvp_enabled: true,
  show_attendee_list: true,
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  recurrence_end_mode: "count",
  recurrence_count: 1000,
  recurrence_until: null,
  series_id: null,
  series_occurrence_date: null,
  ...NOT_CANCELLED,
  meeting_url: null,
  meeting_id: null,
  meeting_passcode: null,
  meeting_show_on_dashboard: true,
  meeting_lead_minutes: 15,
  reminder_days_before: 1,
  ask_head_counts: false,
  allow_others: false,
  others_limit: 1,
  ask_childcare: false,
  ask_food_needs: false,
  chat_enabled: false,
  spot_limit: null,
  reply_by: null,
  calendar_meeting_details: null,
  calendar_event_notes: null,
  calendar_event_location: null,
} as EditableEvent;
const oneOff = { ...series, id: "e1", recurrence_frequency: null, recurrence_end_mode: null, recurrence_count: null } as EditableEvent;
const occurrence = "2027-03-18T01:00:00.000Z";

const jpeg = new ArrayBuffer(4);

const host = (i: number): CoHost => ({
  id: `p${i}`,
  person: { id: `p${i}`, first_name: `Person${i}`, last_name: `Last${i}`, preferred_name: null, suffix: null, avatar_url: null },
});
const none = { canEdit: false, canDelete: false };

function chooseFromSheet(label: string) {
  return jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((options, callback) => {
    callback(options.options.indexOf(label));
  });
}

function answerAlert(label: string) {
  return jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
}

/** iOS says when a sheet has finished closing, which a test does by hand. */
async function dismissSheet(dismissed: () => void) {
  await act(async () => dismissed());
}

/** The open sheet's own word for that, held before it closes. */
function onDismissed(): () => void {
  let node: ReturnType<typeof screen.getByTestId> | null = screen.getByTestId("tell-sheet");
  while (node && !node.props.onDismiss) node = node.parent;
  return node?.props.onDismiss as () => void;
}

const pressSheet = async (id: "tell-confirm" | "tell-other" | "tell-keep") => {
  await fireEvent.press(screen.getByTestId(id));
  await act(async () => {});
};

async function open(group: GroupMembership, props: Parameters<typeof EventFormScreen>[0]) {
  mockGroups = [group];
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <EventFormScreen {...props} />
    </GroupContext.Provider>,
  );
  await act(async () => {});
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  jest.mocked(backend.eventFormSettings).mockResolvedValue({ sharing: { joinDetails: true, notes: true, location: false }, reminders: { enabled: true, defaultDays: 2 } });
  jest.mocked(backend.eventForEdit).mockResolvedValue(series);
  jest.mocked(backend.messagesEnabled).mockResolvedValue(true);
  jest.mocked(backend.eventQuestions).mockResolvedValue({ asked: [], answeredIds: [] });
  jest.mocked(backend.saveEventQuestions).mockResolvedValue({ ok: true });
  jest.mocked(backend.deleteEventQuestion).mockResolvedValue({ ok: true });
  jest.mocked(backend.addEvent).mockResolvedValue({ ok: true, id: "e9" });
  jest.mocked(backend.saveEvent).mockResolvedValue({ ok: true });
  jest.mocked(backend.saveEventDate).mockResolvedValue({ ok: true });
  jest.mocked(backend.cancelEventDate).mockResolvedValue({ ok: true });
  jest.mocked(backend.deleteEvent).mockResolvedValue({ ok: true });
  jest.mocked(backend.cancelMovedDate).mockResolvedValue({ ok: true });
  jest.mocked(backend.eventAccess).mockResolvedValue({ canEdit: false, canDelete: false });
  jest.mocked(backend.editIsCancelled).mockResolvedValue(false);
  jest.mocked(backend.eventHosts).mockResolvedValue({ maker: host(0), makerShown: true, coHosts: [] });
  jest.mocked(backend.coHostCandidates).mockResolvedValue(Array.from({ length: 10 }, (_, i) => host(i).person!));
  jest.mocked(backend.addCoHost).mockResolvedValue({ ok: true });
  jest.mocked(backend.removeCoHost).mockResolvedValue({ ok: true });
  jest.mocked(backend.checkTell).mockResolvedValue("ask");
  jest.mocked(backend.eventGettingThere).mockResolvedValue({ parking: null, entrance: null, accessibility: null, contact: null, contactId: null, phone: null });
  jest.mocked(backend.eventContactChoices).mockResolvedValue([]);
  jest.mocked(backend.saveGettingThere).mockResolvedValue({ ok: true });
  jest.mocked(backend.actAndTell).mockResolvedValue({ ok: true, missed: false });
  jest.mocked(backend.saveCoverPhoto).mockResolvedValue({ ok: true });
  jest.mocked(backend.describeCoverPhoto).mockResolvedValue({ ok: true });
  jest.mocked(backend.removeCoverPhoto).mockResolvedValue({ ok: true });
  jest.mocked(pickPhoto).mockResolvedValue({ uri: "file:///p.jpg", width: 1600, height: 900 });
  jest.mocked(cropToJpeg).mockResolvedValue({ uri: "file:///c.jpg", jpeg });
  jest.mocked(backend.suggestLocations).mockResolvedValue([]);
  jest.mocked(backend.locationAddress).mockResolvedValue(null);
});

describe("Add event", () => {
  it("is refused to a member who can't manage the group's calendar, without reading anything", async () => {
    await open(member, { groupId: "g1" });
    expect(screen.getByText("Only a leader or someone with Manage calendar can change this group’s events.")).toBeTruthy();
    expect(backend.eventFormSettings).not.toHaveBeenCalled();
  });

  it("adds an event for someone with Manage calendar and closes", async () => {
    await open(manager, { groupId: "g1", date: "2027-03-10" });
    expect(screen.getByText("Posting to Tuesday group")).toBeTruthy();
    expect(screen.getByText("Using the group’s settings: Shares join details and notes. Keeps location on the event page.")).toBeTruthy();
    expect(screen.getByLabelText("Send a reminder, 2 days before")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.addEvent).toHaveBeenCalledWith(
      viewer,
      manager,
      expect.objectContaining({ title: "Supper", start_time: "2027-03-10T15:00:00.000Z", end_time: "2027-03-10T16:00:00.000Z", reminder_days_before: 2 }),
      [],
      expect.any(Boolean),
    );
    expect(mockBack).toHaveBeenCalled();
  });

  it("says when a reminder asks, once there is a reply-by date to ask before", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    expect(screen.queryByTestId("reminder-reply-by-help")).toBeNull();
    await fireEvent(screen.getByLabelText("Reply by"), "valueChange", true);
    expect(screen.getByText("Members who haven’t answered are asked this long before the reply-by date.")).toBeTruthy();
    chooseFromSheet("No reminder");
    await fireEvent.press(screen.getByTestId("event-reminder"));
    expect(screen.queryByTestId("reminder-reply-by-help")).toBeNull();
    chooseFromSheet("1 week before");
    await fireEvent.press(screen.getByTestId("event-reminder"));
    expect(screen.getByTestId("reminder-reply-by-help")).toBeTruthy();
    for (const label of ["Ask for RSVPs", "Repeats"]) {
      const on = label === "Ask for RSVPs";
      await fireEvent(screen.getByLabelText(label), "valueChange", !on);
      expect(screen.queryByTestId("reminder-reply-by-help")).toBeNull();
      await fireEvent(screen.getByLabelText(label), "valueChange", on);
      expect(screen.getByTestId("reminder-reply-by-help")).toBeTruthy();
    }
  });

  it("asks for head counts, others and childcare, each shown only once it applies", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    expect(screen.queryByText("Co-hosts and other event settings are set on the whole event.")).toBeNull();
    expect(screen.queryByLabelText("Allow others coming")).toBeNull();
    await fireEvent(screen.getByLabelText("Ask for head counts"), "valueChange", true);
    expect(screen.queryByTestId("event-others-limit")).toBeNull();
    await fireEvent(screen.getByLabelText("Allow others coming"), "valueChange", true);
    await fireEvent(screen.getByLabelText("Ask about childcare"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Increase Others per answer"));
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.addEvent).toHaveBeenCalledWith(
      viewer,
      leader,
      expect.objectContaining({ ask_head_counts: true, allow_others: true, others_limit: 2, ask_childcare: true }),
      [],
      expect.any(Boolean),
    );
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", false);
    expect(screen.queryByLabelText("Ask for head counts")).toBeNull();
  });

  it("asks for a spot limit and a reply-by date, which goes once the event repeats", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.changeText(screen.getByTestId("event-spot-limit"), "0");
    await fireEvent(screen.getByLabelText("Reply by"), "valueChange", true);
    expect(screen.getByTestId("event-reply-by-date")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(screen.getByText("Enter a number of 1 or more.")).toBeTruthy();
    expect(backend.addEvent).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("event-spot-limit"), "12");
    await fireEvent(screen.getByLabelText("Repeats"), "valueChange", true);
    expect(screen.queryByTestId("event-reply-by")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.addEvent).mock.calls[0][2]).toMatchObject({ spot_limit: 12, reply_by: null });
  });

  it("asks for neither with Ask for RSVPs off", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", false);
    expect(screen.queryByTestId("event-spot-limit")).toBeNull();
    expect(screen.queryByTestId("event-reply-by")).toBeNull();
  });

  it("shows what's missing and adds nothing", async () => {
    await open(leader, { groupId: "g1" });
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(screen.getByText("Enter a title.")).toBeTruthy();
    expect(backend.addEvent).not.toHaveBeenCalled();
  });

  it("asks for the repeat rule only once the event repeats", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    expect(screen.queryByText("How often")).toBeNull();
    await fireEvent(screen.getByLabelText("Repeats"), "valueChange", true);
    chooseFromSheet("After a number of times");
    await fireEvent.press(screen.getByTestId("event-ends"));
    await fireEvent.changeText(screen.getByTestId("event-count"), "6");
    await fireEvent.changeText(screen.getByTestId("event-title"), "Study");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.addEvent).toHaveBeenCalledWith(
      viewer,
      leader,
      expect.objectContaining({ recurrence_frequency: "weekly", recurrence_end_mode: "count", recurrence_count: 6 }),
      [],
      expect.any(Boolean),
    );
  });

  it("stays open with the web's words when the add is refused", async () => {
    jest.mocked(backend.addEvent).mockResolvedValue({ ok: false, message: "Couldn't add the event. Try again." });
    await open(leader, { groupId: "g1" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(screen.getByText("Couldn't add the event. Try again.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("Save"));
    const [first, again] = jest.mocked(backend.addEvent).mock.calls.map((call) => call[2].id);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(again).toBe(first);
  });

  it("asks before Cancel throws away what was typed", async () => {
    const alert = answerAlert("Keep editing");
    await open(leader, { groupId: "g1" });
    await fireEvent.press(screen.getByLabelText("Cancel"));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Cancel"));
    expect(alert).toHaveBeenCalledWith("Leave without saving?", "Your changes to this event will be lost.", expect.any(Array));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

describe("Every on Add event", () => {
  const ERROR = "Enter a number from 1 to 12.";
  const line = () => screen.queryByTestId("event-repeats-line");

  async function openRepeating() {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    expect(screen.queryByTestId("event-every")).toBeNull();
    await fireEvent(screen.getByLabelText("Repeats"), "valueChange", true);
    await fireEvent.changeText(screen.getByTestId("event-title"), "Study");
  }

  it("shows once the event repeats, at 1, directly above How often", async () => {
    await openRepeating();
    expect(screen.getByTestId("event-every").props.value).toBe("1");
    expect(screen.getByTestId("event-every").props.keyboardType).toBe("number-pad");
    const labels = screen.getAllByText(/^(Every|How often|Ends)$/).map((node) => node.props.children);
    expect(labels).toEqual(["Every", "How often", "Ends"]);
  });

  it("says the result in words, and follows the number and How often", async () => {
    await openRepeating();
    expect(line()).toHaveTextContent("Repeats weekly");
    await fireEvent.changeText(screen.getByTestId("event-every"), "2");
    expect(line()).toHaveTextContent("Repeats every 2 weeks");
    chooseFromSheet("Monthly");
    await fireEvent.press(screen.getByTestId("event-frequency"));
    expect(line()).toHaveTextContent("Repeats every 2 months");
  });

  it.each(["", "0", "13", "1.5"])("shows the error for %j, hides the line and adds nothing", async (typed) => {
    await openRepeating();
    await fireEvent.changeText(screen.getByTestId("event-every"), typed);
    expect(line()).toBeNull();
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(screen.getByTestId("event-every-error")).toHaveTextContent(ERROR);
    expect(line()).toBeNull();
    expect(backend.addEvent).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("event-every"), "2");
    expect(screen.queryByTestId("event-every-error")).toBeNull();
    expect(line()).toHaveTextContent("Repeats every 2 weeks");
  });

  it("adds the event with the number", async () => {
    await openRepeating();
    await fireEvent.changeText(screen.getByTestId("event-every"), "2");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.addEvent).mock.calls[0][2]).toMatchObject({ recurrence_frequency: "weekly", recurrence_interval: 2 });
  });

  it("adds a one-time event when Repeats is turned off over a number it would refuse", async () => {
    await openRepeating();
    await fireEvent.changeText(screen.getByTestId("event-every"), "13");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.addEvent).not.toHaveBeenCalled();
    await fireEvent(screen.getByLabelText("Repeats"), "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.addEvent).mock.calls[0][2]).toMatchObject({ recurrence_frequency: null, recurrence_interval: 1 });
  });

  it("is not on Edit event", async () => {
    await open(leader, { groupId: "g1", eventId: "s1" });
    expect(screen.queryByTestId("event-every")).toBeNull();
  });
});

describe("Edit event", () => {
  it("asks This date only or Every date for a date of a series, and saves the date as its own row", async () => {
    const sheet = chooseFromSheet("This date only");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    expect(screen.queryByText("Repeats")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("event-title"), "Study at the park");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet.mock.calls[0][0]).toMatchObject({
      title: "Repeating event",
      message: "You’re editing the date Wednesday, March 17, 2027. Save your changes for this date only, or for every date.",
      options: ["This date only", "Every date", "Cancel"],
    });
    expect(backend.saveEventDate).toHaveBeenCalledWith(viewer, "s1", "2027-03-17", { title: "Study at the park", description: null, is_rsvp_enabled: true });
    expect(backend.saveEvent).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalled();
  });

  it("saves a new day and time for one date in the first save, and says nothing is left behind", async () => {
    jest.mocked(backend.checkTell).mockResolvedValue("nobody");
    const sheet = chooseFromSheet("This date only");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent(screen.getByTestId("event-start"), "valueChange", {}, new Date("2027-03-18T23:00:00.000Z"));
    await fireEvent(screen.getByTestId("event-end"), "valueChange", {}, new Date("2027-03-19T00:30:00.000Z"));
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet.mock.calls[0][0].message).toBe(
      "You’re editing the date Wednesday, March 17, 2027. Save your changes for this date only, or for every date.",
    );
    expect(backend.saveEventDate).toHaveBeenCalledTimes(1);
    expect(backend.saveEventDate).toHaveBeenCalledWith(
      viewer,
      "s1",
      "2027-03-17",
      expect.objectContaining({ start_time: "2027-03-18T23:00:00.000Z", end_time: "2027-03-19T00:30:00.000Z" }),
    );
    expect(backend.saveEvent).not.toHaveBeenCalled();
  });

  it("refuses an end before the start of one date, asking nothing and saving nothing", async () => {
    const sheet = chooseFromSheet("This date only");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent(screen.getByTestId("event-end"), "valueChange", {}, new Date("2027-03-18T00:00:00.000Z"));
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(screen.getByText("Enter an end time after the start time.")).toBeTruthy();
    expect(sheet).not.toHaveBeenCalled();
    expect(backend.saveEventDate).not.toHaveBeenCalled();
  });

  it("says an online meeting change is saved only for every date, without naming the time", async () => {
    const sheet = chooseFromSheet("Cancel");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent.changeText(screen.getByLabelText("Meeting link"), "https://example.zoom.us/j/1");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet.mock.calls[0][0].message).toBe(
      "You’re editing the date Wednesday, March 17, 2027. Save your changes for this date only, or for every date. Changes to the cover photo, who can see who’s coming, online meeting, reminder, calendar subscriptions, head counts, spot limit, questions or food needs are saved only for every date.",
    );
  });

  it("keeps head counts out of a save for one date, and says they are saved only for every date", async () => {
    const sheet = chooseFromSheet("This date only");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent(screen.getByLabelText("Ask for head counts"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet.mock.calls[0][0].message).toMatch(
      / Changes to the cover photo, who can see who’s coming, online meeting, reminder, calendar subscriptions, head counts, spot limit, questions or food needs are saved only for every date\.$/,
    );
    expect(jest.mocked(backend.saveEventDate).mock.calls[0][3]).not.toHaveProperty("ask_head_counts");
    expect(backend.saveEvent).not.toHaveBeenCalled();
  });

  it("shows the whole-event line once, and no settings, for a date moved on its own", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, id: "e4", series_id: "s1", series_occurrence_date: occurrence });
    await open(leader, { groupId: "g1", eventId: "e4" });
    expect(screen.getAllByText("Co-hosts and other event settings are set on the whole event.")).toHaveLength(1);
    expect(screen.queryByLabelText("Ask for head counts")).toBeNull();
  });

  it("saves every date of the series on the series row", async () => {
    chooseFromSheet("Every date");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Study");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveEvent).toHaveBeenCalledWith(viewer, "g1", "s1", expect.objectContaining({ title: "Study", reminder_days_before: 1 }));
  });

  it("saves a one-off without asking", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions");
    await open(leader, { groupId: "g1", eventId: "e1", occurrence });
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet).not.toHaveBeenCalled();
    expect(backend.saveEvent).toHaveBeenCalledWith(viewer, "g1", "e1", expect.objectContaining({ title: "Weekly study" }));
  });

  it("says when the event is gone", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(null);
    await open(leader, { groupId: "g1", eventId: "e1" });
    expect(screen.getByText("This event isn’t on the calendar any more.")).toBeTruthy();
  });
});

describe("Questions and food needs", () => {
  const meal: EventQuestion = {
    id: "q1",
    kind: "choice",
    prompt: "Meal",
    is_required: false,
    choices: [
      { id: "c1", label: "Chicken" },
      { id: "c2", label: "Vegetarian" },
    ],
  };
  const press = async (label: string) => {
    await fireEvent.press(screen.getByLabelText(label));
    await act(async () => {});
  };
  const editing = async (asked: EventQuestion[], answeredIds: string[] = [], event = oneOff) => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(event);
    jest.mocked(backend.eventQuestions).mockResolvedValue({ asked, answeredIds });
    await open(leader, { groupId: "g1", eventId: event.id });
  };

  it("adds up to three questions, and saves them with the event", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await press("Add question");
    await fireEvent.changeText(screen.getByTestId("question-1-prompt"), "What can you bring?");
    await fireEvent.press(screen.getByTestId("question-1-required"));
    await press("Add question");
    await press("Add question");
    expect(screen.queryByLabelText("Add question")).toBeNull();
    await fireEvent.press(screen.getByTestId("question-3-delete"));
    await fireEvent.press(screen.getByTestId("question-2-delete"));
    await fireEvent(screen.getByLabelText("Ask about food needs"), "valueChange", true);
    await press("Save");
    expect(backend.addEvent).toHaveBeenCalledWith(viewer, leader, expect.objectContaining({ ask_food_needs: true }), [
      expect.objectContaining({ kind: "short_answer", prompt: "What can you bring?", is_required: true, choices: [] }),
    ], expect.any(Boolean));
  });

  it("marks an empty question and an empty choice, and saves nothing", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await press("Add question");
    await fireEvent.press(screen.getByRole("tab", { name: "Choose one" }));
    await press("Save");
    expect(screen.getByText("Enter a question.")).toBeTruthy();
    expect(screen.getAllByText("Enter a choice.").length).toBeGreaterThan(0);
    expect(backend.addEvent).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("question-1-prompt"), "Meal");
    expect(screen.queryByText("Enter a question.")).toBeNull();
  });

  it("hides them, and saves none, with Ask for RSVPs off", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await press("Add question");
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", false);
    expect(screen.queryByTestId("event-questions")).toBeNull();
    await press("Save");
    expect(jest.mocked(backend.addEvent).mock.calls[0][3]).toEqual([]);
  });

  it("saves changed questions before the event, and leaves unchanged ones alone", async () => {
    await editing([meal]);
    await press("Save");
    expect(backend.saveEventQuestions).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("question-1-prompt"), "Your meal");
    await press("Save");
    expect(backend.saveEventQuestions).toHaveBeenCalledWith(viewer, "e1", [{ ...meal, prompt: "Your meal" }], [meal]);
    expect(backend.saveEvent).toHaveBeenCalledTimes(2);
  });

  it("sends an undone question again after the questions saved and the event did not", async () => {
    jest.mocked(backend.checkTell).mockResolvedValue("nobody");
    await editing([meal]);
    jest.mocked(backend.saveEvent).mockResolvedValueOnce({ ok: false, message: "Couldn't save the event. Try again." });
    await press("Add question");
    await fireEvent.changeText(screen.getByTestId("question-2-prompt"), "What can you bring?");
    await press("Save");
    expect(backend.saveEventQuestions).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId("question-2-delete"));
    await press("Save");
    const [, , sent, stored] = jest.mocked(backend.saveEventQuestions).mock.calls[1];
    expect(sent).toEqual([meal]);
    expect(stored).toEqual([meal, expect.objectContaining({ prompt: "What can you bring?" })]);
    await press("Save");
    expect(backend.saveEventQuestions).toHaveBeenCalledTimes(2);
  });

  it("sends the questions again after a save that failed, even put back as they were", async () => {
    await editing([meal]);
    jest.mocked(backend.saveEventQuestions).mockResolvedValueOnce({ ok: false, stale: false, message: "Couldn't save the event. Try again." });
    await fireEvent.changeText(screen.getByTestId("question-1-prompt"), "Your meal");
    await press("Save");
    expect(backend.saveEvent).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("question-1-prompt"), "Meal");
    await press("Save");
    expect(backend.saveEventQuestions).toHaveBeenLastCalledWith(viewer, "e1", [meal], [meal]);
    expect(backend.saveEventQuestions).toHaveBeenCalledTimes(2);
    expect(backend.saveEvent).toHaveBeenCalledTimes(1);
  });

  it("lets an answered question have its words fixed only", async () => {
    await editing([meal], ["q1"]);
    expect(screen.getByText("People have answered. You can fix typos, but not delete choices or make it required.")).toBeTruthy();
    expect(screen.queryByLabelText("Delete choice 1")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Short answer" })).toBeNull();
    expect(screen.getByTestId("question-1-required").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByTestId("question-1-add-choice"));
    expect(screen.getByTestId("question-1-choice-3")).toBeTruthy();
    expect(screen.getByLabelText("Delete choice 3")).toBeTruthy();
  });

  it("asks before deleting an answered question, then deletes it at once", async () => {
    const alert = answerAlert("Delete question");
    await editing([meal], ["q1"]);
    await press("Delete question");
    expect(alert.mock.calls[0][0]).toBe("Delete this question and its answers?");
    expect(backend.deleteEventQuestion).toHaveBeenCalledWith(viewer, "e1", "q1");
    expect(screen.queryByTestId("question-1")).toBeNull();
    expect(backend.saveEvent).not.toHaveBeenCalled();
  });

  it("shows the questions as they are now when someone answered since, and saves nothing else", async () => {
    await editing([meal]);
    jest.mocked(backend.saveEventQuestions).mockResolvedValue({ ok: false, stale: true, message: "Couldn't save the event. Try again." });
    jest.mocked(backend.eventQuestions).mockResolvedValue({ asked: [meal], answeredIds: ["q1"] });
    await fireEvent.press(screen.getByLabelText("Delete choice 1"));
    await press("Save");
    expect(backend.saveEvent).not.toHaveBeenCalled();
    expect(screen.getByText("Couldn't save the event. Try again.")).toBeTruthy();
    expect(screen.getByText(/^People have answered\./)).toBeTruthy();
    expect(screen.getByTestId("question-1-choice-1").props.value).toBe("Chicken");
  });

  it("shows no questions on a date moved on its own", async () => {
    await editing([], [], { ...oneOff, id: "e4", series_id: "s1", series_occurrence_date: occurrence });
    expect(screen.queryByTestId("event-questions")).toBeNull();
    expect(screen.getAllByText(WHOLE_EVENT_LINE)).toHaveLength(1);
  });
});

describe("Let the group see who's coming", () => {
  const field = () => screen.queryByLabelText("Let the group see who’s coming");

  it("starts on for a new event, shows only while the event asks for RSVPs, and is saved", async () => {
    await open(leader, { groupId: "g1" });
    expect(field()!.props.value).toBe(true);
    expect(screen.getByText(SHOW_ATTENDEES_HELP)).toBeTruthy();
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", false);
    expect(field()).toBeNull();
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", true);
    await fireEvent(field()!, "valueChange", false);
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.addEvent).toHaveBeenCalledWith(viewer, leader, expect.objectContaining({ show_attendee_list: false }), [], expect.any(Boolean));
  });

  it("gives way to one whole-event line on a moved date, which saves none", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, id: "e4", series_id: "s1", series_occurrence_date: occurrence });
    await open(leader, { groupId: "g1", eventId: "e4" });
    expect(field()).toBeNull();
    expect(screen.getAllByText(WHOLE_EVENT_LINE)).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.saveEvent).mock.calls[0][3]).not.toHaveProperty("show_attendee_list");
  });

  it("is said to be left out when a date is saved on its own", async () => {
    const sheet = chooseFromSheet("This date only");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent(field()!, "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet.mock.calls[0][0].message).toContain("who can see who’s coming");
    expect(jest.mocked(backend.saveEventDate).mock.calls[0][3]).not.toHaveProperty("show_attendee_list");
  });
});

describe("Chat for this event", () => {
  const toggle = () => screen.queryByTestId("event-chat-switch");

  it("starts off for a new event, and is saved once it is on", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    expect(toggle()!.props.value).toBe(false);
    expect(screen.queryByText(/Turning it off hides the chat/)).toBeNull();
    await fireEvent(toggle()!, "valueChange", true);
    expect(screen.getByText(/It closes 7 days after the event\. Turning it off hides the chat/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.addEvent).toHaveBeenCalledWith(viewer, leader, expect.objectContaining({ chat_enabled: true }), [], expect.any(Boolean));
  });

  it("goes with Ask for RSVPs or Repeats, and with Messages off for the church", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent(toggle()!, "valueChange", true);
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", false);
    expect(toggle()).toBeNull();
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", true);
    await fireEvent(screen.getByLabelText("Repeats"), "valueChange", true);
    expect(toggle()).toBeNull();
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.addEvent).mock.calls[0][2]).not.toHaveProperty("chat_enabled");
  });

  it("isn't offered while Messages is off, nor on a repeating event or a date moved on its own", async () => {
    jest.mocked(backend.messagesEnabled).mockResolvedValue(false);
    await open(leader, { groupId: "g1" });
    expect(toggle()).toBeNull();
    jest.mocked(backend.messagesEnabled).mockResolvedValue(true);
    await open(leader, { groupId: "g1", eventId: "s1" });
    expect(toggle()).toBeNull();
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, id: "d1", series_id: "s1" });
    await open(leader, { groupId: "g1", eventId: "d1" });
    expect(toggle()).toBeNull();
  });

  it("shows as off and says why while names are kept back, and leaves the saved choice alone", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, chat_enabled: true });
    await open(leader, { groupId: "g1", eventId: "e1" });
    expect(toggle()!.props.value).toBe(true);
    await fireEvent(screen.getByTestId("event-show-attendees"), "valueChange", false);
    expect(toggle()!.props).toMatchObject({ value: false, disabled: true });
    expect(screen.getByText("Turn on “Let the group see who’s coming” to use the chat.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.saveEvent).mock.calls[0][3]).not.toHaveProperty("chat_enabled");
  });

  it("is turned off by a co-host", async () => {
    jest.mocked(backend.eventAccess).mockResolvedValue({ canEdit: true, canDelete: false });
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, chat_enabled: true });
    await open(member, { groupId: "g1", eventId: "e1" });
    await fireEvent(toggle()!, "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveEvent).toHaveBeenCalledWith(viewer, "g1", "e1", expect.objectContaining({ chat_enabled: false }));
  });
});

describe("who can open Edit event", () => {
  it("is this event's hosts, and no other member", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    await open(member, { groupId: "g1", eventId: "e1" });
    expect(screen.getByText("Only this event’s hosts, a leader or someone with Manage calendar can change it.")).toBeTruthy();
    expect(backend.eventForEdit).not.toHaveBeenCalled();
  });

  it("lets a co-host save, with the co-hosts only to read", async () => {
    jest.mocked(backend.eventAccess).mockResolvedValue({ canEdit: true, canDelete: false });
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    jest.mocked(backend.eventHosts).mockResolvedValue({ maker: host(0), makerShown: true, coHosts: [host(1)] });
    await open(member, { groupId: "g1", eventId: "e1" });
    expect(screen.getByText("Person1 Last1")).toBeTruthy();
    expect(screen.queryByLabelText("Add co-host")).toBeNull();
    expect(screen.queryByLabelText("Remove Person1 Last1")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveEvent).toHaveBeenCalledWith(viewer, "g1", "e1", expect.anything());
  });
});

describe("Co-hosts on the form", () => {
  const addRows = () => screen.queryAllByLabelText(/^Add Person/).map((row) => row.props.accessibilityLabel);
  const openAdd = async () => {
    await fireEvent.press(screen.getByLabelText("Add co-host"));
    await act(async () => {});
  };

  it("shows on a date of a series, and an add there is written to the series", async () => {
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    expect(screen.getByText("Co-hosts can edit this event and see every answer.")).toBeTruthy();
    expect(screen.queryByText(WHOLE_EVENT_LINE)).toBeNull();
    await openAdd();
    await fireEvent.press(screen.getByLabelText("Add Person3 Last3"));
    expect(backend.addCoHost).toHaveBeenCalledWith(viewer, "g1", "s1", "p3");
    expect(screen.getByLabelText("Remove Person3 Last3")).toBeTruthy();
    expect(addRows()).not.toContain("Add Person3 Last3");
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("gives way to the whole-event line on a moved date", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, id: "e4", series_id: "s1", series_occurrence_date: occurrence });
    await open(leader, { groupId: "g1", eventId: "e4" });
    expect(screen.getByText(WHOLE_EVENT_LINE)).toBeTruthy();
    expect(screen.queryByText("Co-hosts")).toBeNull();
    expect(backend.eventHosts).not.toHaveBeenCalled();
  });

  it("is not on Add event", async () => {
    await open(leader, { groupId: "g1" });
    expect(screen.queryByText("Co-hosts")).toBeNull();
    expect(screen.queryByText(WHOLE_EVENT_LINE)).toBeNull();
  });

  it("lists seven members and how many more, then every match of a search", async () => {
    await open(leader, { groupId: "g1", eventId: "s1" });
    await openAdd();
    expect(addRows()).toEqual([1, 2, 3, 4, 5, 6, 7].map((i) => `Add Person${i} Last${i}`));
    expect(screen.getByText("2 more. Search to find anyone in the group.")).toBeTruthy();
    expect(screen.queryByLabelText("Add")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("co-host-search"), "person");
    expect(addRows()).toHaveLength(9);
    expect(screen.getByText("9 found")).toBeTruthy();
    expect(screen.queryByText(/more\. Search/)).toBeNull();
    await fireEvent.changeText(screen.getByTestId("co-host-search"), "nobody");
    expect(screen.getByText("No one matches your search.")).toBeTruthy();
  });

  it("removes a co-host with the x at once", async () => {
    jest.mocked(backend.eventHosts).mockResolvedValue({ maker: host(0), makerShown: true, coHosts: [host(1)] });
    await open(leader, { groupId: "g1", eventId: "s1" });
    expect(screen.queryByText("Remove")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Remove Person1 Last1"));
    expect(backend.removeCoHost).toHaveBeenCalledWith(viewer, "g1", "s1", "p1");
    expect(screen.queryByText("Person1 Last1")).toBeNull();
  });

  it("keeps the list and says so when a change is refused", async () => {
    jest.mocked(backend.addCoHost).mockResolvedValue({ ok: false, message: "Couldn't add the co-host. Try again." });
    await open(leader, { groupId: "g1", eventId: "s1" });
    await openAdd();
    await fireEvent.press(screen.getByLabelText("Add Person3 Last3"));
    expect(screen.getByText("Couldn't add the co-host. Try again.")).toBeTruthy();
    expect(screen.queryByLabelText("Remove Person3 Last3")).toBeNull();
  });

  it("reads the list again after a failed remove, in case it landed", async () => {
    jest.mocked(backend.eventHosts).mockResolvedValueOnce({ maker: host(0), makerShown: true, coHosts: [host(1)] });
    jest.mocked(backend.removeCoHost).mockResolvedValue({ ok: false, message: "Couldn't remove the co-host. Try again." });
    await open(leader, { groupId: "g1", eventId: "s1" });
    await fireEvent.press(screen.getByLabelText("Remove Person1 Last1"));
    await act(async () => {});
    expect(screen.getByText("Couldn't remove the co-host. Try again.")).toBeTruthy();
    expect(screen.queryByText("Person1 Last1")).toBeNull();
  });

  it("holds Save while a change is pending, so a refusal is seen", async () => {
    let answer: (result: { ok: false; message: string }) => void = () => {};
    jest.mocked(backend.addCoHost).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open(leader, { groupId: "g1", eventId: "s1" });
    await openAdd();
    await fireEvent.press(screen.getByLabelText("Add Person3 Last3"));
    await fireEvent.press(screen.getByText("Save"));
    expect(backend.saveEvent).not.toHaveBeenCalled();
    await act(async () => answer({ ok: false, message: "Couldn't add the co-host. Try again." }));
    expect(screen.getByText("Couldn't add the co-host. Try again.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save"));
    expect(backend.saveEvent).toHaveBeenCalled();
  });
});

describe("Edit event on a cancelled event", () => {
  it("goes to the event's page instead, on the date asked for", async () => {
    jest.mocked(backend.editIsCancelled).mockResolvedValue(true);
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    expect(backend.editIsCancelled).toHaveBeenCalledWith(viewer, "g1", "s1", occurrence);
    expect(mockDismissTo).toHaveBeenCalledWith(`/g/g1/calendar/s1?occurrence=${encodeURIComponent(occurrence)}`);
    expect(screen.queryByLabelText("Save")).toBeNull();
  });

  it("goes to a page of another group inside the tabs' own", async () => {
    jest.mocked(backend.editIsCancelled).mockResolvedValue(true);
    await open({ ...leader, groupId: "g2" }, { groupId: "g2", eventId: "e1" });
    expect(mockDismissTo).toHaveBeenCalledWith("/g/g1/calendar/in/g2/e1");
  });

  it("keeps the form and says to restore it when it was cancelled since", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    jest.mocked(backend.saveEvent).mockResolvedValue({ ok: false, message: CANCELLED_EDIT });
    await open(leader, { groupId: "g1", eventId: "e1" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(screen.getByText(CANCELLED_EDIT)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe("the event's actions", () => {
  const shown = { ...series, start_time: occurrence, end_time: "2027-03-18T02:30:00.000Z" } as Event;

  it("are not shown to a member", async () => {
    await render(
      <GroupContext.Provider value={{ viewer, group: member }}>
        <EventManage event={shown} occurrence={occurrence} access={none} hasDateToCome placement="header" />
      </GroupContext.Provider>,
    );
    expect(screen.queryByLabelText("Edit event")).toBeNull();
  });

  it("are Edit event alone for a co-host, in the menu and in the sheet", async () => {
    const access = { canEdit: true, canDelete: false };
    const sheet = chooseFromSheet("Edit event");
    await render(
      <GroupContext.Provider value={{ viewer, group: member }}>
        <EventManage event={shown} occurrence={occurrence} access={access} hasDateToCome placement="header" />
        <EventManage event={shown} occurrence={occurrence} access={access} hasDateToCome placement="inline" />
      </GroupContext.Provider>,
    );
    expect(screen.getByLabelText("Edit event")).toBeTruthy();
    expect(screen.queryByLabelText("Delete event")).toBeNull();
    await fireEvent.press(screen.getByTestId("event-actions"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Edit event", "Cancel"]);
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it("include Delete event for the person who made it", async () => {
    await render(
      <GroupContext.Provider value={{ viewer, group: member }}>
        <EventManage event={shown} occurrence={occurrence} access={{ canEdit: true, canDelete: true }} hasDateToCome placement="header" />
      </GroupContext.Provider>,
    );
    expect(screen.getByLabelText("Delete event")).toBeTruthy();
  });

  it("add the cancels that can be made, for a co-host too, and close with Close", async () => {
    const onCancel = jest.fn();
    const sheet = chooseFromSheet("Cancel this date");
    await render(
      <GroupContext.Provider value={{ viewer, group: member }}>
        <EventManage event={shown} occurrence={occurrence} access={{ canEdit: true, canDelete: false }} hasDateToCome onCancel={onCancel} placement="inline" />
      </GroupContext.Provider>,
    );
    await fireEvent.press(screen.getByTestId("event-actions"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Edit event", "Cancel this date", "Cancel event", "Close"]);
    expect(onCancel).toHaveBeenCalledWith("cancel", { eventId: "s1", date: "2027-03-17", target: "date" }, "Wednesday, March 17, 2027");
  });

  it("are Delete event alone on a cancelled event, and nothing for someone who can't delete", async () => {
    const cancelled = { ...shown, event_cancelled_at: "2026-12-01T00:00:00Z" };
    const actions = (canDelete: boolean) => (
      <GroupContext.Provider value={{ viewer, group: member }}>
        <EventManage event={cancelled} occurrence={occurrence} access={{ canEdit: true, canDelete }} hasDateToCome onCancel={jest.fn()} placement="inline" />
      </GroupContext.Provider>
    );
    const sheet = chooseFromSheet("Cancel");
    const { rerender } = await render(actions(true));
    await fireEvent.press(screen.getByTestId("event-actions"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Delete event", "Cancel"]);
    await rerender(actions(false));
    expect(screen.queryByTestId("event-actions")).toBeNull();
  });

  it("open Edit event on the series with the date", async () => {
    await render(
      <GroupContext.Provider value={{ viewer, group: leader }}>
        <EventManage event={shown} occurrence={occurrence} access={none} hasDateToCome placement="header" />
      </GroupContext.Provider>,
    );
    await fireEvent.press(screen.getByLabelText("Edit event"));
    expect(mockPush).toHaveBeenCalledWith(editHref("g1", shown, occurrence));
    expect(editHref("g1", shown, occurrence)).toEqual({
      pathname: "/g/[groupId]/calendar/edit/[eventId]",
      params: { groupId: "g1", eventId: "s1", in: "g1", occurrence },
    });
    expect(editHref("g1", { ...shown, series_id: "s0", recurrence_frequency: null }, occurrence)).toEqual({
      pathname: "/g/[groupId]/calendar/edit/[eventId]",
      params: { groupId: "g1", eventId: "s1", in: "g1" },
    });
  });

  async function askDelete(shownEvent: Event, stored: EditableEvent | null, date: string | null) {
    jest.mocked(backend.eventForEdit).mockResolvedValue(stored);
    await render(
      <GroupContext.Provider value={{ viewer, group: leader }}>
        <EventManage event={shownEvent} occurrence={date} access={none} hasDateToCome placement="header" />
      </GroupContext.Provider>,
    );
    await fireEvent.press(screen.getByLabelText("Delete event"));
    await act(async () => {});
  }
  const quietly = () => fireEvent(screen.getByTestId("tell-switch"), "valueChange", false);

  it.each([
    [true, 1],
    [false, 0],
  ])("close the event's page once a delete is done and its sheet has closed, only while it is shown (shown: %s)", async (focused, backs) => {
    mockFocused = focused;
    await askDelete(oneOff, oneOff, null);
    const dismissed = onDismissed();
    await pressSheet("tell-confirm");
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
    await dismissSheet(dismissed);
    mockFocused = true;
    expect(backend.actAndTell).toHaveBeenCalledWith(
      viewer,
      { action: "delete", eventId: "e1", date: null },
      { note: null, requestId: expect.any(String) },
      "Couldn't delete the event. Try again.",
    );
    expect(backend.deleteEvent).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(backs);
  });

  it("say when some people weren't told of a delete, and close the page after that", async () => {
    jest.mocked(backend.actAndTell).mockResolvedValue({ ok: true, missed: true });
    const alert = answerAlert("OK");
    await askDelete(oneOff, oneOff, null);
    const dismissed = onDismissed();
    await pressSheet("tell-confirm");
    expect(alert).not.toHaveBeenCalled();
    await dismissSheet(dismissed);
    expect(alert.mock.calls[0][0]).toBe("Done, but some people weren’t told.");
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("delete one date of a series with a cancelled row when nobody is told", async () => {
    await askDelete(shown, series, occurrence);
    expect(screen.getByText("Delete which dates?")).toBeTruthy();
    expect(screen.getByText("This event repeats. Delete only the Wednesday, March 17, 2027 date, or every date?")).toBeTruthy();
    expect(backend.checkTell).toHaveBeenCalledWith(viewer, { action: "delete", eventId: "s1", date: "2027-03-17" });
    await quietly();
    await pressSheet("tell-confirm");
    expect(backend.cancelEventDate).toHaveBeenCalledWith(viewer, expect.objectContaining({ series_id: "s1", start_time: occurrence, is_cancelled: true }));
    expect(backend.actAndTell).not.toHaveBeenCalled();
  });

  it("ask for All dates with how many are still to come, keeping the note", async () => {
    await askDelete(shown, series, occurrence);
    await fireEvent.changeText(screen.getByTestId("tell-note"), "We meet no more.");
    await pressSheet("tell-other");
    expect(screen.getByText("Delete every date?")).toBeTruthy();
    expect(screen.getByText(/^This deletes every date of this repeating event, including \d+ dates still to come\.$/)).toBeTruthy();
    expect(backend.checkTell).toHaveBeenLastCalledWith(viewer, { action: "delete", eventId: "s1", date: null });
    await pressSheet("tell-confirm");
    expect(jest.mocked(backend.actAndTell).mock.calls[0].slice(1, 3)).toEqual([
      { action: "delete", eventId: "s1", date: null },
      { note: "We meet no more.", requestId: expect.any(String) },
    ]);
  });

  it("confirm a one-off once, with no choice when it is cancelled already", async () => {
    jest.mocked(backend.checkTell).mockResolvedValue("none");
    await askDelete(oneOff, oneOff, null);
    expect(screen.getByText("Delete this event?")).toBeTruthy();
    expect(screen.getByText("This can’t be undone.")).toBeTruthy();
    expect(screen.queryByTestId("tell-switch")).toBeNull();
    expect(screen.queryByText(/told/)).toBeNull();
    await pressSheet("tell-confirm");
    expect(backend.deleteEvent).toHaveBeenCalledWith(viewer, "g1", "e1");
  });

  it("cancel a date moved on its own rather than delete it, so the series' date stays deleted", async () => {
    const moved = { ...oneOff, id: "e4", series_id: "s1", series_occurrence_date: occurrence } as EditableEvent;
    await askDelete(moved, moved, null);
    await quietly();
    await pressSheet("tell-confirm");
    expect(backend.cancelMovedDate).toHaveBeenCalledWith(viewer, "g1", "e4");
    expect(backend.deleteEvent).not.toHaveBeenCalled();
  });

  it("delete nothing when the sheet is closed", async () => {
    await askDelete(shown, series, null);
    await pressSheet("tell-keep");
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
    expect(backend.deleteEvent).not.toHaveBeenCalled();
    expect(backend.actAndTell).not.toHaveBeenCalled();
  });

  it("say when the event is gone already", async () => {
    const alert = answerAlert("OK");
    await askDelete(shown, null, null);
    expect(alert).toHaveBeenCalledWith("Not deleted", "This event isn’t on the calendar any more.");
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
  });
});

describe("Telling people about a change", () => {
  const at = "2027-03-05T00:00:00.000Z";
  async function change(id = "e1") {
    jest.mocked(backend.eventForEdit).mockResolvedValue(id === "e1" ? oneOff : series);
    await open(leader, { groupId: "g1", eventId: id, occurrence: id === "e1" ? null : occurrence });
    await fireEvent.changeText(screen.getByTestId("event-location"), "Library");
  }
  const save = async () => {
    await fireEvent.press(screen.getByLabelText("Save"));
    await act(async () => {});
  };

  it("asks before anything is saved, and closing the question keeps the form", async () => {
    await change();
    await fireEvent.press(screen.getByLabelText("Add question"));
    await fireEvent.changeText(screen.getByTestId("question-1-prompt"), "Bringing?");
    await save();
    expect(screen.getByText("Tell people about this change?")).toBeTruthy();
    expect(screen.getByTestId("tell-switch").props.value).toBe(true);
    expect(backend.checkTell).toHaveBeenCalledWith(viewer, expect.objectContaining({ action: "change", eventId: "e1", date: null }));
    await pressSheet("tell-keep");
    expect(backend.saveEvent).not.toHaveBeenCalled();
    expect(backend.saveEventQuestions).not.toHaveBeenCalled();
    expect(backend.actAndTell).not.toHaveBeenCalled();
    expect(screen.getByTestId("event-location").props.value).toBe("Library");
  });

  it("saves and tells with the note, and starts with the choice on the next time", async () => {
    await change();
    await save();
    await quietlyAsk();
    await pressSheet("tell-keep");
    await save();
    expect(screen.getByTestId("tell-switch").props.value).toBe(true);
    await fireEvent.changeText(screen.getByTestId("tell-note"), "  Park behind.  ");
    const dismissed = onDismissed();
    await pressSheet("tell-confirm");
    const [, question, tell] = jest.mocked(backend.actAndTell).mock.calls[0];
    expect(question.change).toMatchObject({ location: "Library" });
    expect(question.change).not.toHaveProperty("start_time");
    expect(tell.note).toBe("Park behind.");
    expect(backend.saveEvent).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    await dismissSheet(dismissed);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  const quietlyAsk = () => fireEvent(screen.getByTestId("tell-switch"), "valueChange", false);

  it("saves as before and tells nobody with the choice off", async () => {
    await change();
    await save();
    await quietlyAsk();
    expect(screen.getByText("Nobody is told.")).toBeTruthy();
    expect(screen.queryByTestId("tell-note")).toBeNull();
    await pressSheet("tell-confirm");
    expect(backend.saveEvent).toHaveBeenCalledWith(viewer, "g1", "e1", expect.objectContaining({ location: "Library" }));
    expect(backend.actAndTell).not.toHaveBeenCalled();
  });

  it("saves at once when there is nobody to tell, or only the title changes", async () => {
    jest.mocked(backend.checkTell).mockResolvedValue("nobody");
    await change();
    await save();
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
    expect(backend.saveEvent).toHaveBeenCalledTimes(1);
  });

  it("doesn't check whom to tell when only the title changes", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    await open(leader, { groupId: "g1", eventId: "e1" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Study");
    await save();
    expect(backend.checkTell).not.toHaveBeenCalled();
    expect(backend.saveEvent).toHaveBeenCalledTimes(1);
  });

  it("asks about one date with only what that date can change", async () => {
    chooseFromSheet("This date only");
    await change("s1");
    await save();
    await pressSheet("tell-confirm");
    const [, question] = jest.mocked(backend.actAndTell).mock.calls[0];
    expect(question).toMatchObject({ action: "change", eventId: "s1", date: "2027-03-17" });
    expect(Object.keys(question.change!).sort()).toEqual(["description", "is_rsvp_enabled", "location", "title"]);
    expect(backend.saveEventDate).not.toHaveBeenCalled();
  });

  it("keeps the question open after a failure, and tries again with the same id", async () => {
    jest.mocked(backend.actAndTell).mockResolvedValueOnce({ ok: false, message: "Couldn't save the event. Try again." });
    await change();
    await save();
    await pressSheet("tell-confirm");
    expect(screen.getByTestId("tell-failure")).toHaveTextContent("Couldn't save the event. Try again.");
    await pressSheet("tell-confirm");
    const ids = jest.mocked(backend.actAndTell).mock.calls.map((call) => call[2].requestId);
    expect(ids[0]).toBe(ids[1]);
  });

  it("sends again only what the failed save sent, so another host's time stays", async () => {
    jest.mocked(backend.saveEvent).mockResolvedValueOnce({ ok: false, message: "Couldn't save the event. Try again." });
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    await open(leader, { groupId: "g1", eventId: "e1" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Study");
    await save();
    await save();
    expect(backend.checkTell).not.toHaveBeenCalled();
    expect(jest.mocked(backend.saveEvent).mock.calls[1][3]).not.toHaveProperty("start_time");
  });

  it("asks again and sends the times and place a save that may have landed sent, though the form is back as it was", async () => {
    jest.mocked(backend.actAndTell).mockResolvedValue({ ok: false, message: "Couldn't save this date. Try again." });
    chooseFromSheet("This date only");
    await change("s1");
    const at = async (start: string, end: string) => {
      await fireEvent(screen.getByTestId("event-start"), "valueChange", {}, new Date(start));
      await fireEvent(screen.getByTestId("event-end"), "valueChange", {}, new Date(end));
    };
    await at("2027-03-18T01:00:00.000Z", "2027-03-18T02:00:00.000Z");
    await save();
    await pressSheet("tell-confirm");
    await pressSheet("tell-keep");
    await at(occurrence, "2027-03-18T02:30:00.000Z");
    await fireEvent.changeText(screen.getByTestId("event-location"), "");
    jest.mocked(backend.checkTell).mockResolvedValue("nobody");
    await save();
    const all = expect.objectContaining({ location: null, start_time: occurrence, end_time: "2027-03-18T02:30:00.000Z" });
    expect(backend.checkTell).toHaveBeenLastCalledWith(viewer, { action: "change", eventId: "s1", date: "2027-03-17", change: all });
    expect(backend.saveEventDate).toHaveBeenCalledWith(viewer, "s1", "2027-03-17", all);
  });

  it("goes back to the form with the reason when the event was cancelled since", async () => {
    jest.mocked(backend.actAndTell).mockResolvedValue({ ok: false, message: CANCELLED_EDIT });
    await change();
    await save();
    const dismissed = onDismissed();
    await pressSheet("tell-confirm");
    await dismissSheet(dismissed);
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
    expect(screen.getByTestId("event-save-failure")).toHaveTextContent(CANCELLED_EDIT);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("says when it is saved and some people weren't told", async () => {
    jest.mocked(backend.actAndTell).mockResolvedValue({ ok: true, missed: true });
    const alert = answerAlert("OK");
    await change();
    await save();
    const dismissed = onDismissed();
    await pressSheet("tell-confirm");
    await dismissSheet(dismissed);
    expect(alert.mock.calls[0][0]).toBe("Saved, but some people weren’t told.");
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("leaves an event with no end alone, though the form suggests one", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, start_time: at, end_time: null });
    await open(leader, { groupId: "g1", eventId: "e1" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Study");
    await save();
    expect(jest.mocked(backend.saveEvent).mock.calls[0][3]).not.toHaveProperty("end_time");
    expect(backend.checkTell).not.toHaveBeenCalled();
  });
});

describe("Tell the group", () => {
  const told = () => jest.mocked(backend.addEvent).mock.calls[0][4];
  const save = async () => {
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
  };

  beforeEach(() => jest.spyOn(Date, "now").mockReturnValue(new Date("2027-03-01T12:00:00Z").getTime()));

  it("starts on for a one-time event and says who is told", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(true);
    expect(screen.getByText("Members of Tuesday group get one notification or email about this event.")).toBeTruthy();
    await save();
    expect(told()).toBe(true);
  });

  it("tells nobody once it is turned off", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent(screen.getByLabelText("Tell the group"), "valueChange", false);
    expect(screen.getByText("Nobody is told about this event.")).toBeTruthy();
    await save();
    expect(told()).toBe(false);
  });

  it("starts off for an event that repeats weekly, and keeps a choice made before that", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent(screen.getByLabelText("Repeats"), "valueChange", true);
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(false);
    await fireEvent(screen.getByLabelText("Tell the group"), "valueChange", true);
    await save();
    expect(told()).toBe(true);
  });

  it("follows Every until it is touched: on at every 2 weeks, off at every week", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent(screen.getByLabelText("Repeats"), "valueChange", true);
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(false);
    await fireEvent.changeText(screen.getByTestId("event-every"), "2");
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(true);
    await fireEvent.changeText(screen.getByTestId("event-every"), "1");
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(false);
    await fireEvent(screen.getByLabelText("Tell the group"), "valueChange", false);
    await fireEvent.changeText(screen.getByTestId("event-every"), "2");
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(false);
  });

  it("is off and can't be used for an event that has already started", async () => {
    await open(leader, { groupId: "g1", date: "2027-02-10" });
    const row = screen.getByTestId("tell-group-switch");
    expect(row.props.value).toBe(false);
    expect(row.props.disabled).toBe(true);
    expect(screen.getByText("This event has already started, so nobody is told.")).toBeTruthy();
    await save();
    expect(told()).toBe(false);
  });

  it("tells nobody when the start passes while the form is open", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(true);
    jest.mocked(Date.now).mockReturnValue(new Date("2027-03-11T12:00:00Z").getTime());
    await save();
    expect(told()).toBe(false);
  });

  it("isn't on the form that changes an event", async () => {
    await open(leader, { groupId: "g1", eventId: "s1" });
    expect(screen.queryByLabelText("Tell the group")).toBeNull();
  });
});

describe("Show me as a host", () => {
  const NEW_LINE =
    " Changes to the cover photo, who can see who’s coming, whether you show as a host, online meeting, reminder, calendar subscriptions, head counts, spot limit, questions or food needs are saved only for every date.";
  const mine = { ...series, created_by: "u1", show_maker_as_host: true } as EditableEvent;
  const field = () => screen.queryByTestId("event-show-as-host");

  // The person who made an event edits and deletes it without Manage calendar.
  beforeEach(() => {
    jest.mocked(backend.eventAccess).mockResolvedValue({ canEdit: true, canDelete: true });
  });

  it("is on the form for a new event, on, with its help text, with RSVPs on or off, and is added with it", async () => {
    await open(manager, { groupId: "g1", date: "2027-03-10" });
    expect(screen.getByText(SHOW_AS_HOST_LABEL)).toBeTruthy();
    expect(screen.getByText(SHOW_AS_HOST_HELP)).toBeTruthy();
    expect(field()!.props.value).toBe(true);
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", false);
    expect(field()).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.addEvent).mock.calls[0][2]).toMatchObject({ show_maker_as_host: true });
  });

  it("adds the event with it off once the person turns it off", async () => {
    await open(manager, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent(field()!, "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.addEvent).mock.calls[0][2]).toMatchObject({ show_maker_as_host: false });
  });

  it("shows the person who made the event their own choice, from a date of a repeating event too", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...mine, show_maker_as_host: false });
    await open(member, { groupId: "g1", eventId: "s1", occurrence });
    expect(field()!.props.value).toBe(false);
    expect(screen.getByText(SHOW_AS_HOST_HELP)).toBeTruthy();
  });

  it("shows no switch to a leader, someone with Manage calendar or a co-host who did not make the event, and they save nothing of it", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, created_by: "p0", show_maker_as_host: false } as EditableEvent);
    jest.mocked(backend.eventAccess).mockResolvedValue({ canEdit: true, canDelete: false });
    for (const group of [leader, manager, member]) {
      await open(group, { groupId: "g1", eventId: "e1" });
      expect(field()).toBeNull();
      expect(screen.queryByText(SHOW_AS_HOST_LABEL)).toBeNull();
      await fireEvent.press(screen.getByLabelText("Save"));
      await screen.unmount();
    }
    expect(backend.saveEvent).toHaveBeenCalledTimes(3);
    for (const call of jest.mocked(backend.saveEvent).mock.calls) expect(call[3]).not.toHaveProperty("show_maker_as_host");
  });

  it("shows no switch when no person is on record as having made the event", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, created_by: null, show_maker_as_host: true } as EditableEvent);
    await open(leader, { groupId: "g1", eventId: "e1" });
    expect(field()).toBeNull();
  });

  it("shows no switch on a date saved on its own, also to the person who saved it", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...mine, id: "e4", recurrence_frequency: null, series_id: "s1", series_occurrence_date: occurrence } as EditableEvent);
    await open(leader, { groupId: "g1", eventId: "e4" });
    expect(field()).toBeNull();
    expect(screen.getByText(WHOLE_EVENT_LINE)).toBeTruthy();
  });

  it("saves a one-off with the choice only once it is changed", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...mine, id: "e1", recurrence_frequency: null } as EditableEvent);
    await open(member, { groupId: "g1", eventId: "e1" });
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.saveEvent).mock.calls[0][3]).not.toHaveProperty("show_maker_as_host");
    await screen.unmount();
    await open(member, { groupId: "g1", eventId: "e1" });
    await fireEvent(field()!, "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.saveEvent).mock.calls[1][3]).toMatchObject({ show_maker_as_host: false });
  });

  it("sends the switch as it stands after a save that carried it failed, since that one may have landed", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...mine, id: "e1", recurrence_frequency: null } as EditableEvent);
    jest.mocked(backend.saveEvent).mockResolvedValueOnce({ ok: false, message: "Couldn't save the event. Try again." });
    await open(member, { groupId: "g1", eventId: "e1" });
    await fireEvent(field()!, "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.saveEvent).mock.calls[0][3]).toMatchObject({ show_maker_as_host: false });
    await fireEvent(field()!, "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(jest.mocked(backend.saveEvent).mock.calls[1][3]).toMatchObject({ show_maker_as_host: true });
  });

  it("says, when only the switch changed from a date, that it is saved only for every date, and This date only leaves it", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(mine);
    const sheet = chooseFromSheet("This date only");
    await open(member, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent(field()!, "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet.mock.calls[0][0].message).toBe(
      `You’re editing the date Wednesday, March 17, 2027. Save your changes for this date only, or for every date.${NEW_LINE}`,
    );
    expect(jest.mocked(backend.saveEventDate).mock.calls[0][3]).not.toHaveProperty("show_maker_as_host");
    expect(backend.saveEvent).not.toHaveBeenCalled();
  });

  it("saves the switch for Every date", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(mine);
    chooseFromSheet("Every date");
    await open(member, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent(field()!, "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveEvent).toHaveBeenCalledWith(viewer, "g1", "s1", expect.objectContaining({ show_maker_as_host: false }));
    expect(backend.saveEventDate).not.toHaveBeenCalled();
  });

  it("names the switch in the sentence for another change too, and keeps today's sentence for a person without it", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(mine);
    const sheet = chooseFromSheet("Cancel");
    await open(member, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent.changeText(screen.getByLabelText("Meeting link"), "https://example.zoom.us/j/1");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet.mock.calls[0][0].message).toMatch(new RegExp(`${NEW_LINE.replace(/[.]/g, "\\.")}$`));
    await screen.unmount();

    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...mine, created_by: "p0" });
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await fireEvent.changeText(screen.getByLabelText("Meeting link"), "https://example.zoom.us/j/1");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(sheet.mock.calls[1][0].message).toMatch(
      / Changes to the cover photo, who can see who’s coming, online meeting, reminder, calendar subscriptions, head counts, spot limit, questions or food needs are saved only for every date\.$/,
    );
  });
});

describe("The Location field's suggestions", () => {
  const OAK = { id: "p1", text: "200 Oak Street, Springfield, IL, USA", main: "200 Oak Street", secondary: "Springfield, IL, USA" };
  const FULL = "200 Oak St, Springfield, IL 62701, USA";
  const suggest = jest.mocked(backend.suggestLocations);
  /** Types, then waits past the pause after the last keystroke. */
  async function typeLocation(text: string) {
    await fireEvent.changeText(screen.getByTestId("event-location"), text);
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 300))));
  }
  const save = async () => {
    await fireEvent.press(screen.getByLabelText("Save"));
    await act(async () => {});
  };
  beforeEach(() => {
    suggest.mockResolvedValue([OAK]);
    jest.mocked(backend.locationAddress).mockResolvedValue(FULL);
    jest.mocked(backend.checkTell).mockResolvedValue("nobody");
  });

  it("show on Add event from 3 characters, with the Google Maps credit", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await typeLocation("20");
    expect(suggest).not.toHaveBeenCalled();
    expect(screen.queryByTestId("location-suggestions")).toBeNull();
    await typeLocation("200");
    expect(screen.getByText("200 Oak Street")).toBeTruthy();
    expect(screen.getByText("Springfield, IL, USA")).toBeTruthy();
    expect(screen.getByText("Google Maps")).toBeTruthy();
  });

  it("save what was typed when nothing is chosen", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await typeLocation("Room 242");
    expect(screen.getByTestId("location-suggestions")).toBeTruthy();
    await save();
    expect(backend.addEvent).toHaveBeenCalledWith(viewer, leader, expect.objectContaining({ location: "Room 242" }), [], expect.any(Boolean));
  });

  it("save the chosen address on Add event", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await typeLocation("200 Oak");
    await fireEvent.press(screen.getByText("200 Oak Street"));
    expect(screen.queryByTestId("location-suggestions")).toBeNull();
    expect(screen.getByTestId("event-location").props.value).toBe(FULL);
    await save();
    expect(backend.addEvent).toHaveBeenCalledWith(viewer, leader, expect.objectContaining({ location: FULL }), [], expect.any(Boolean));
  });

  it("show on Edit event, and the chosen address is what saves", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    await open(leader, { groupId: "g1", eventId: "e1", occurrence: null });
    await typeLocation("200 Oak");
    await fireEvent.press(screen.getByText("200 Oak Street"));
    await save();
    expect(backend.saveEvent).toHaveBeenCalledWith(viewer, "g1", "e1", expect.objectContaining({ location: FULL }));
  });

  it("show on This date only, and the chosen address saves for that date", async () => {
    chooseFromSheet("This date only");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await typeLocation("200 Oak");
    await fireEvent.press(screen.getByText("200 Oak Street"));
    await save();
    expect(backend.saveEventDate).toHaveBeenCalledWith(viewer, "s1", "2027-03-17", expect.objectContaining({ location: FULL }));
  });

  it.each([
    ["is down", () => Promise.reject(new Error("offline"))],
    ["never answers", () => new Promise<never>(() => {})],
  ])("leave a plain field that still saves when the service %s", async (_name, answer) => {
    suggest.mockImplementation(answer);
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await typeLocation("12 Elm Street");
    expect(screen.queryByTestId("location-suggestions")).toBeNull();
    await save();
    expect(backend.addEvent).toHaveBeenCalledWith(viewer, leader, expect.objectContaining({ location: "12 Elm Street" }), [], expect.any(Boolean));
    expect(alert).not.toHaveBeenCalled();
    expect(screen.queryByTestId("event-save-failure")).toBeNull();
  });
});

describe("Getting there on the form", () => {
  const ann = { id: "p1", first_name: "Ann", last_name: "Sampleton", preferred_name: null, suffix: null };
  const bo = { id: "p2", first_name: "Bo", last_name: "Demoski", preferred_name: null, suffix: null };
  const stored = { parking: "Lot B", entrance: null, accessibility: null, contact: ann, contactId: "p1", phone: null };
  const EVERY_DATE = "These are saved for every date.";
  const tree = () => JSON.stringify(screen.toJSON());

  beforeEach(() => {
    jest.mocked(backend.checkTell).mockResolvedValue("nobody");
    jest.mocked(backend.eventContactChoices).mockResolvedValue([ann, bo]);
  });

  it.each([true, false])("has the three fields and the contact directly after Location, with RSVPs %s", async (rsvp) => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent(screen.getByLabelText("Ask for RSVPs"), "valueChange", rsvp);
    const at = ["event-location", "event-parking", "event-entrance", "event-accessibility", "event-contact", "event-start"].map((id) => tree().indexOf(`"${id}"`));
    expect(at.every((index) => index > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const id of ["event-parking", "event-entrance", "event-accessibility"]) expect(screen.getByTestId(id).props.placeholder).toBeUndefined();
    expect(screen.getByLabelText("Contact on the day, No contact")).toBeTruthy();
    expect(backend.eventContactChoices).toHaveBeenCalledWith(viewer, "g1", null);
    expect(backend.eventGettingThere).not.toHaveBeenCalled();
  });

  it("says they are saved for every date only on an event that repeats", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    expect(screen.queryByText(EVERY_DATE)).toBeNull();
    await fireEvent(screen.getByLabelText("Repeats"), "valueChange", true);
    expect(screen.getByText(EVERY_DATE)).toBeTruthy();
  });

  it("lists No contact first, then the hosts by last name, and adds the event with what was entered", async () => {
    const sheet = chooseFromSheet("Ann Sampleton");
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.changeText(screen.getByTestId("event-parking"), " Lot B ");
    await fireEvent.press(screen.getByTestId("event-contact"));
    expect(sheet.mock.calls[0][0]).toMatchObject({ title: "Contact on the day", options: ["No contact", "Bo Demoski", "Ann Sampleton", "Cancel"] });
    expect(screen.getByLabelText("Contact on the day, Ann Sampleton")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.addEvent).toHaveBeenCalledWith(
      viewer,
      leader,
      expect.objectContaining({ parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: "p1" }),
      [],
      expect.any(Boolean),
    );
    expect(backend.saveGettingThere).not.toHaveBeenCalled();
  });

  it("saves a change to the whole event before a save of one date, which carries none of it", async () => {
    jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
    chooseFromSheet("This date only");
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    expect(backend.eventGettingThere).toHaveBeenCalledWith(viewer, "g1", "s1", "2027-03-17");
    expect(backend.eventContactChoices).toHaveBeenCalledWith(viewer, "g1", "s1");
    expect(screen.getByTestId("event-parking").props.value).toBe("Lot B");
    expect(screen.getByText(EVERY_DATE)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("event-entrance"), "Side door");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveGettingThere).toHaveBeenCalledWith(viewer, "g1", "s1", { entrance: "Side door" });
    expect(backend.saveEventDate).toHaveBeenCalledWith(viewer, "s1", "2027-03-17", { title: "Weekly study", description: null, is_rsvp_enabled: true });
    expect(jest.mocked(backend.saveGettingThere).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(backend.saveEventDate).mock.invocationCallOrder[0]);
    expect(mockBack).toHaveBeenCalled();
  });

  it("saves a change made on a date moved on its own to its series", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, id: "e4", series_id: "s1", series_occurrence_date: occurrence });
    jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
    chooseFromSheet("No contact");
    await open(leader, { groupId: "g1", eventId: "e4" });
    expect(backend.eventGettingThere).toHaveBeenCalledWith(viewer, "g1", "s1", "2027-03-17");
    expect(screen.getByText(EVERY_DATE)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("event-contact"));
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveGettingThere).toHaveBeenCalledWith(viewer, "g1", "s1", { contact_profile_id: null });
    const [, , id, update] = jest.mocked(backend.saveEvent).mock.calls[0];
    expect(id).toBe("e4");
    expect(update).not.toHaveProperty("contact_profile_id");
  });

  it("saves the whole event with them, and leaves them alone when nothing of them changed", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
    await open(leader, { groupId: "g1", eventId: "e1" });
    expect(screen.queryByText(EVERY_DATE)).toBeNull();
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveEvent).toHaveBeenCalledTimes(1);
    expect(backend.saveGettingThere).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("event-parking"), "");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveGettingThere).toHaveBeenCalledWith(viewer, "g1", "e1", { parking: null });
  });

  it("writes a value put back after the event's own save failed", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    jest.mocked(backend.eventGettingThere).mockResolvedValue({ ...stored, parking: "Lot A" });
    jest.mocked(backend.saveEvent).mockResolvedValueOnce({ ok: false, message: "Couldn’t save the event. Try again." });
    await open(leader, { groupId: "g1", eventId: "e1" });
    await fireEvent.changeText(screen.getByTestId("event-parking"), "Lot B");
    await fireEvent.press(screen.getByLabelText("Save"));
    await act(async () => {});
    expect(backend.saveGettingThere).toHaveBeenCalledTimes(1);
    expect(backend.saveGettingThere).toHaveBeenLastCalledWith(viewer, "g1", "e1", { parking: "Lot B" });
    expect(mockBack).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("event-parking"), "Lot A");
    await fireEvent.press(screen.getByLabelText("Save"));
    await act(async () => {});
    expect(backend.saveGettingThere).toHaveBeenCalledTimes(2);
    expect(backend.saveGettingThere).toHaveBeenLastCalledWith(viewer, "g1", "e1", { parking: "Lot A" });
    expect(mockBack).toHaveBeenCalled();
  });

  it("stops with the reason when they can't be saved, and saves nothing else", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
    jest.mocked(backend.saveGettingThere).mockResolvedValue({ ok: false, message: "Couldn’t save the event. Try again." });
    await open(leader, { groupId: "g1", eventId: "e1" });
    await fireEvent.changeText(screen.getByTestId("event-accessibility"), "Ramp at the side door");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(screen.getByTestId("event-save-failure").props.children).toBe("Couldn’t save the event. Try again.");
    expect(backend.saveEvent).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  describe("with people to tell about a change of place", () => {
    beforeEach(() => {
      jest.mocked(backend.checkTell).mockResolvedValue("ask");
      jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
      jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
    });
    const saveBoth = async () => {
      await open(leader, { groupId: "g1", eventId: "e1" });
      await fireEvent.changeText(screen.getByTestId("event-location"), "Library");
      await fireEvent.changeText(screen.getByTestId("event-parking"), "Street");
      await fireEvent.press(screen.getByLabelText("Save"));
      await act(async () => {});
      expect(backend.saveGettingThere).not.toHaveBeenCalled();
      await pressSheet("tell-confirm");
    };

    it("saves them before the event once the question is answered", async () => {
      await saveBoth();
      expect(backend.saveGettingThere).toHaveBeenCalledWith(viewer, "g1", "e1", { parking: "Street" });
      expect(backend.actAndTell).toHaveBeenCalledTimes(1);
      expect(jest.mocked(backend.saveGettingThere).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(backend.actAndTell).mock.invocationCallOrder[0]);
    });

    it("tells nobody and saves nothing else when they can't be saved", async () => {
      jest.mocked(backend.saveGettingThere).mockResolvedValue({ ok: false, message: "Couldn’t save the event. Try again." });
      await saveBoth();
      expect(backend.saveGettingThere).toHaveBeenCalledTimes(1);
      expect(backend.actAndTell).not.toHaveBeenCalled();
      expect(backend.saveEvent).not.toHaveBeenCalled();
    });
  });

  describe("when the form changes the co-hosts", () => {
    const person3 = { id: "p3", first_name: "Person3", last_name: "Last3", preferred_name: null, suffix: null };
    const none = { ...stored, contact: null, contactId: null };

    it("offers a co-host added on the form", async () => {
      const sheet = chooseFromSheet("Person3 Last3");
      await open(leader, { groupId: "g1", eventId: "s1" });
      jest.mocked(backend.eventContactChoices).mockResolvedValue([ann, bo, person3]);
      await fireEvent.press(screen.getByLabelText("Add co-host"));
      await act(async () => {});
      await fireEvent.press(screen.getByLabelText("Add Person3 Last3"));
      await act(async () => {});
      expect(backend.eventContactChoices).toHaveBeenCalledTimes(2);
      await fireEvent.press(screen.getByTestId("event-contact"));
      expect(sheet.mock.calls.at(-1)![0].options).toContain("Person3 Last3");
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(backend.saveGettingThere).toHaveBeenCalledWith(viewer, "g1", "s1", { contact_profile_id: "p3" });
    });

    it("shows No contact once the contact is removed as a co-host, and still after they are added back", async () => {
      jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
      jest.mocked(backend.eventHosts).mockResolvedValue({ maker: host(0), makerShown: true, coHosts: [host(1)] });
      await open(leader, { groupId: "g1", eventId: "s1" });
      jest.mocked(backend.eventGettingThere).mockResolvedValue(none);
      jest.mocked(backend.eventContactChoices).mockResolvedValue([bo]);
      await fireEvent.press(screen.getByLabelText("Remove Person1 Last1"));
      await act(async () => {});
      expect(screen.getByLabelText("Contact on the day, No contact")).toBeTruthy();
      jest.mocked(backend.eventContactChoices).mockResolvedValue([ann, bo]);
      await fireEvent.press(screen.getByLabelText("Add co-host"));
      await act(async () => {});
      await fireEvent.press(screen.getByLabelText("Add Person1 Last1"));
      await act(async () => {});
      expect(screen.getByLabelText("Contact on the day, No contact")).toBeTruthy();
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(backend.saveGettingThere).not.toHaveBeenCalled();
    });

    it("leaves a contact someone else chose alone when the host didn't change it", async () => {
      jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
      await open(leader, { groupId: "g1", eventId: "s1" });
      jest.mocked(backend.eventGettingThere).mockResolvedValue({ ...stored, contact: bo, contactId: "p2" });
      jest.mocked(backend.eventContactChoices).mockResolvedValue([ann, bo, person3]);
      await fireEvent.press(screen.getByLabelText("Add co-host"));
      await act(async () => {});
      await fireEvent.press(screen.getByLabelText("Add Person3 Last3"));
      await act(async () => {});
      expect(screen.getByLabelText("Contact on the day, Bo Demoski")).toBeTruthy();
      await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(backend.saveGettingThere).not.toHaveBeenCalled();
    });

    it("keeps a contact the host chose when a new read arrives, and saves it", async () => {
      chooseFromSheet("Ann Sampleton");
      jest.mocked(backend.eventGettingThere).mockResolvedValue(none);
      await open(leader, { groupId: "g1", eventId: "s1" });
      await fireEvent.press(screen.getByTestId("event-contact"));
      jest.mocked(backend.eventGettingThere).mockResolvedValue({ ...stored, contact: bo, contactId: "p2" });
      jest.mocked(backend.eventContactChoices).mockResolvedValue([ann, bo, person3]);
      await fireEvent.press(screen.getByLabelText("Add co-host"));
      await act(async () => {});
      await fireEvent.press(screen.getByLabelText("Add Person3 Last3"));
      await act(async () => {});
      expect(screen.getByLabelText("Contact on the day, Ann Sampleton")).toBeTruthy();
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(backend.saveGettingThere).toHaveBeenCalledWith(viewer, "g1", "s1", { contact_profile_id: "p1" });
    });

    it("reads the hosts again when a chosen contact is refused", async () => {
      chooseFromSheet("Bo Demoski");
      jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
      jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
      jest.mocked(backend.saveGettingThere).mockResolvedValue({ ok: false, message: "Couldn’t save the event. Try again." });
      await open(leader, { groupId: "g1", eventId: "e1" });
      jest.mocked(backend.eventContactChoices).mockResolvedValue([ann]);
      await fireEvent.press(screen.getByTestId("event-contact"));
      await fireEvent.press(screen.getByLabelText("Save"));
      await act(async () => {});
      expect(backend.eventContactChoices).toHaveBeenCalledTimes(2);
      expect(screen.getByLabelText("Contact on the day, No contact")).toBeTruthy();
    });
  });

  it("says so in place of the choice when the hosts can't be read, and leaves the contact out of the save", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(oneOff);
    jest.mocked(backend.eventGettingThere).mockResolvedValue(stored);
    jest.mocked(backend.eventContactChoices).mockRejectedValue(new ReadError("ref-1"));
    await open(leader, { groupId: "g1", eventId: "e1" });
    expect(screen.queryByTestId("event-contact")).toBeNull();
    expect(screen.getByText("Couldn’t load the hosts to choose from.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("event-parking"), "Street");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(backend.saveGettingThere).toHaveBeenCalledWith(viewer, "g1", "e1", { parking: "Street" });
  });
});

describe("Cover photo", () => {
  const UPLOAD_FAILED = "Couldn’t upload the photo. Try again.";
  const withPhoto = { ...oneOff, cover_photo_url: "stored", cover_photo_shape: "card", cover_photo_description: "An invitation" } as EditableEvent;
  const order = () =>
    (["describeCoverPhoto", "saveEvent", "actAndTell", "addEvent", "saveCoverPhoto", "removeCoverPhoto"] as const)
      .flatMap((name) => jest.mocked(backend[name] as jest.Mock).mock.invocationCallOrder.map((at) => ({ name, at })))
      .sort((a, b) => a.at - b.at)
      .map(({ name }) => name);
  const press = async (name: string) => {
    await fireEvent.press(screen.getByLabelText(name));
    await act(async () => {});
  };
  async function choosePhoto(button: string) {
    await press(button);
    await press("Save photo");
  }

  it("is uploaded once the event is added, under the new event's id", async () => {
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await choosePhoto("Add cover photo");
    await fireEvent.changeText(screen.getByLabelText("Photo description"), " A table ");
    await press("Save");
    expect(order()).toEqual(["addEvent", "saveCoverPhoto"]);
    const id = jest.mocked(backend.addEvent).mock.calls[0][2].id;
    expect(backend.saveCoverPhoto).toHaveBeenCalledWith(viewer, "g1", id, { jpeg, shape: "wide" }, "A table");
    expect(mockBack).toHaveBeenCalled();
  });

  it("leaves the event added when the upload fails, and says so before it closes", async () => {
    jest.mocked(backend.saveCoverPhoto).mockResolvedValue({ ok: false, message: "Couldn't upload the photo. Try again." });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await choosePhoto("Add cover photo");
    await press("Save");
    expect(alert.mock.calls[0][0]).toBe(UPLOAD_FAILED);
    expect(mockBack).not.toHaveBeenCalled();
    await act(async () => alert.mock.calls[0][2]?.[0].onPress?.());
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(backend.addEvent).toHaveBeenCalledTimes(1);
  });

  it("uploads nothing when the event isn't added", async () => {
    jest.mocked(backend.addEvent).mockResolvedValue({ ok: false, message: "Couldn't add the event. Try again." });
    await open(leader, { groupId: "g1", date: "2027-03-10" });
    await fireEvent.changeText(screen.getByTestId("event-title"), "Supper");
    await choosePhoto("Add cover photo");
    await press("Save");
    expect(backend.saveCoverPhoto).not.toHaveBeenCalled();
  });

  it("is changed after the event is saved, keeping its words", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(withPhoto);
    await open(leader, { groupId: "g1", eventId: "e1" });
    await choosePhoto("Change cover photo");
    await press("Save");
    expect(order()).toEqual(["saveEvent", "saveCoverPhoto"]);
    expect(backend.saveCoverPhoto).toHaveBeenCalledWith(viewer, "g1", "e1", { jpeg, shape: "wide" }, "An invitation");
    expect(jest.mocked(backend.saveEvent).mock.calls[0][3]).not.toHaveProperty("cover_photo_url");
  });

  it("is removed after the event is saved, and a failure says so", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(withPhoto);
    jest.mocked(backend.removeCoverPhoto).mockResolvedValue({ ok: false, message: "Couldn't remove the photo. Try again." });
    const alert = answerAlert("OK");
    await open(leader, { groupId: "g1", eventId: "e1" });
    await press("Remove cover photo");
    await press("Save");
    expect(order()).toEqual(["saveEvent", "removeCoverPhoto"]);
    expect(alert.mock.calls[0][0]).toBe("Couldn’t remove the photo. Try again.");
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("saves changed words alone before the event, and nothing else when that fails", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(withPhoto);
    jest.mocked(backend.describeCoverPhoto).mockResolvedValueOnce({ ok: false, message: "Couldn't save the event. Try again." });
    await open(leader, { groupId: "g1", eventId: "e1" });
    await fireEvent.changeText(screen.getByLabelText("Photo description"), "A card with flowers");
    await press("Save");
    expect(order()).toEqual(["describeCoverPhoto"]);
    expect(screen.getByText("Couldn't save the event. Try again.")).toBeTruthy();
    // It may have landed, so changing the words back still sends them.
    await fireEvent.changeText(screen.getByLabelText("Photo description"), "An invitation");
    await press("Save");
    expect(jest.mocked(backend.describeCoverPhoto).mock.calls[1].slice(1)).toEqual(["g1", "e1", "stored", "An invitation"]);
    expect(order()).toEqual(["describeCoverPhoto", "describeCoverPhoto", "saveEvent"]);
    expect(mockBack).toHaveBeenCalled();
  });

  it("shows another host's photo once its words couldn't be saved over it", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValueOnce(withPhoto);
    jest.mocked(backend.describeCoverPhoto).mockResolvedValue({ ok: false, message: "Couldn't save the event. Try again." });
    await open(leader, { groupId: "g1", eventId: "e1" });
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...withPhoto, cover_photo_url: "theirs", cover_photo_description: "Theirs" });
    await fireEvent.changeText(screen.getByLabelText("Photo description"), "Mine");
    await press("Save");
    expect(screen.getByLabelText("Photo description").props.value).toBe("Theirs");
    await press("Save");
    expect(backend.describeCoverPhoto).toHaveBeenCalledTimes(1);
    expect(backend.saveEvent).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["changed", { cover_photo_url: "theirs", cover_photo_description: "Theirs" }, "Theirs"],
    ["removed", { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null }, undefined],
    ["left alone", {}, "Mine"],
  ])("closes the question about people only when another host has changed the photo (%s)", async (_name, theirs, words) => {
    const shown = { ...withPhoto, start_time: "2099-03-04T01:00:00.000Z", end_time: null } as EditableEvent;
    jest.mocked(backend.eventForEdit).mockResolvedValueOnce(shown);
    jest.mocked(backend.describeCoverPhoto).mockResolvedValue({ ok: false, message: "Couldn't save the event. Try again." });
    await open(leader, { groupId: "g1", eventId: "e1" });
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...shown, ...theirs } as EditableEvent);
    await fireEvent.changeText(screen.getByTestId("event-location"), "Library");
    await fireEvent.changeText(screen.getByLabelText("Photo description"), "Mine");
    await press("Save");
    const dismissed = onDismissed();
    await pressSheet("tell-confirm");
    expect(backend.actAndTell).not.toHaveBeenCalled();
    if (words === "Mine") {
      expect(screen.getByTestId("tell-failure")).toBeTruthy();
      return;
    }
    expect(screen.queryByTestId("tell-sheet")).toBeNull();
    await dismissSheet(dismissed);
    expect(screen.getByTestId("event-save-failure")).toBeTruthy();
    expect(screen.queryByLabelText("Photo description")?.props.value).toBe(words);
  });

  it("follows a save that tells people, and one alert says both when neither fully worked", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...withPhoto, start_time: "2099-03-04T01:00:00.000Z", end_time: null });
    jest.mocked(backend.actAndTell).mockResolvedValue({ ok: true, missed: true });
    jest.mocked(backend.saveCoverPhoto).mockResolvedValue({ ok: false, message: "Couldn't upload the photo. Try again." });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await open(leader, { groupId: "g1", eventId: "e1" });
    await fireEvent.changeText(screen.getByTestId("event-location"), "Library");
    await choosePhoto("Change cover photo");
    await press("Save");
    const dismissed = onDismissed();
    await pressSheet("tell-confirm");
    await dismissSheet(dismissed);
    expect(order()).toEqual(["actAndTell", "saveCoverPhoto"]);
    expect(alert.mock.calls[0][0]).toContain(UPLOAD_FAILED);
    expect(alert.mock.calls[0][0]).not.toBe(UPLOAD_FAILED);
  });

  it("isn't saved with This date only, which says so", async () => {
    const sheet = chooseFromSheet("This date only");
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...withPhoto, ...{ recurrence_frequency: "weekly", id: "s1" } } as EditableEvent);
    await open(leader, { groupId: "g1", eventId: "s1", occurrence });
    await press("Remove cover photo");
    await press("Save");
    expect(sheet.mock.calls[0][0].message).toContain("Changes to the cover photo,");
    expect(backend.saveEventDate).toHaveBeenCalled();
    expect(backend.removeCoverPhoto).not.toHaveBeenCalled();
  });

  it("isn't offered for a date saved on its own", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue({ ...oneOff, series_id: "s1", series_occurrence_date: occurrence } as EditableEvent);
    await open(leader, { groupId: "g1", eventId: "e1" });
    expect(screen.queryByLabelText("Add cover photo")).toBeNull();
  });

  it("asks before Cancel throws a removal away", async () => {
    jest.mocked(backend.eventForEdit).mockResolvedValue(withPhoto);
    const alert = answerAlert("Keep editing");
    await open(leader, { groupId: "g1", eventId: "e1" });
    await press("Remove cover photo");
    await press("Cancel");
    expect(alert).toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe("Make a copy", () => {
  const source = {
    ...oneOff,
    title: "Harvest Dinner",
    created_by: "p0",
    show_maker_as_host: false,
    cover_photo_url: "https://x/a.jpg",
    cover_photo_shape: "wide",
    cover_photo_description: "A long table",
  } as EditableEvent;
  const weekly = { recurrence_frequency: "weekly", recurrence_end_mode: "never" };
  const question: EventQuestion = { id: "q1", kind: "short_answer", prompt: "Allergies", is_required: false, choices: [] };
  const item = (name: string, needed: number, is_every_date = false) => ({ id: name, name, needed, is_every_date });
  const added = () => jest.mocked(backend.addEvent).mock.calls[0][2];

  function reads(event: EditableEvent = source, detail: Partial<EventDetail> = {}) {
    jest.mocked(backend.event).mockResolvedValue({ event, hosts: { maker: host(0), makerShown: false, coHosts: [host(1), host(2)] }, ...detail } as EventDetail);
    jest.mocked(backend.eventForEdit).mockResolvedValue(event);
    jest.mocked(backend.eventQuestions).mockResolvedValue({ asked: [question], answeredIds: ["q1"] });
    jest.mocked(backend.eventItems).mockResolvedValue({ members_add_items: true, items: [item("Chili", 2, true), item("Cake", 1)] } as unknown as EventItemList);
    jest.mocked(backend.eventContactChoices).mockResolvedValue([host(5).person!]);
    jest.mocked(backend.coverFile).mockResolvedValue({ uri: "file:///a.jpg", jpeg });
  }
  const openCopy = () => open(leader, { groupId: "g1", copyOf: "e1" });
  async function chooseDay(testID: string, day: string) {
    await fireEvent.press(screen.getByTestId(testID));
    // The month on screen is the test's own, 2027-03.
    await fireEvent.press(screen.getByLabelText(day));
  }
  const save = async () => {
    await fireEvent.press(screen.getByLabelText("Save"));
    await act(async () => {});
  };

  beforeEach(() => {
    jest.spyOn(Date, "now").mockReturnValue(new Date("2027-03-01T18:00:00Z").getTime());
    jest.mocked(backend.addEventItem).mockResolvedValue({ ok: true });
    jest.mocked(backend.setMembersAddItems).mockResolvedValue({ ok: true });
    reads();
  });

  const menu = (group: GroupMembership, props: Partial<Parameters<typeof EventManage>[0]> = {}) =>
    render(
      <GroupContext.Provider value={{ viewer, group }}>
        <EventManage event={oneOff} occurrence={null} access={{ canEdit: true, canDelete: false }} hasDateToCome placement="inline" {...props} />
      </GroupContext.Provider>,
    );
  const options = async () => {
    const sheet = chooseFromSheet("Cancel");
    await fireEvent.press(screen.getByTestId("event-actions"));
    return sheet.mock.calls.at(-1)![0].options;
  };

  it("is directly after Edit event for someone who can add events, and not for a co-host", async () => {
    await menu(manager);
    expect(await options()).toEqual(["Edit event", "Make a copy", "Delete event", "Cancel"]);
    await screen.unmount();
    await menu(member);
    expect(await options()).toEqual(["Edit event", "Cancel"]);
  });

  it("is first on a cancelled event, and gone when the date shown was deleted", async () => {
    await menu(leader, { event: { ...oneOff, event_cancelled_at: "2026-12-01T00:00:00Z" } });
    expect(await options()).toEqual(["Make a copy", "Delete event", "Cancel"]);
    await screen.unmount();
    await menu(leader, { event: series, isDateGone: true });
    expect(await options()).not.toContain("Make a copy");
  });

  it("opens Add event with the date shown of a repeating event", async () => {
    await menu(leader, { event: { ...series, start_time: occurrence } });
    chooseFromSheet("Make a copy");
    await fireEvent.press(screen.getByTestId("event-actions"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/[groupId]/calendar/new", params: { groupId: "g1", in: "g1", copy: "s1", occurrence } });
  });

  it("fills in the form, with no date", async () => {
    await openCopy();
    expect(backend.event).toHaveBeenCalledWith(viewer, "g1", "e1", null);
    expect(screen.getByTestId("event-title").props.value).toBe("Harvest Dinner");
    expect(screen.getByLabelText("Start time, No date")).toBeTruthy();
    expect(screen.getByLabelText("End time, No date")).toBeTruthy();
    expect(screen.getByLabelText(SHOW_AS_HOST_LABEL).props.value).toBe(true);
    expect(screen.getByLabelText("Reply by").props.value).toBe(false);
    expect(screen.getByTestId("cover-preview-wide")).toBeTruthy();
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(true);
    const texts = screen.getAllByText(/^(Show me as a host|Co-hosts|Person1 Last1|What’s needed|Chili|2 needed|You can change this list.*|Send a reminder)$/).map((node) => node.props.children);
    expect(texts).toEqual(["Show me as a host", "Co-hosts", "Person1 Last1", "What’s needed", "Chili", "2 needed", "You can change this list on the event’s page after you save.", "Send a reminder"]);
  });

  it("copies the date the page showed", async () => {
    reads({ ...series, start_time: occurrence } as EditableEvent);
    await open(leader, { groupId: "g1", copyOf: "s1", occurrence });
    expect(backend.event).toHaveBeenCalledWith(viewer, "g1", "s1", occurrence);
  });

  it("keeps the list of a copied event that was cancelled", async () => {
    jest.spyOn(Date, "now").mockReturnValue(new Date("2027-03-20T18:00:00Z").getTime());
    jest.useFakeTimers({ now: new Date("2027-03-20T18:00:00Z"), doNotFake: ["setTimeout", "setInterval", "setImmediate", "nextTick", "queueMicrotask"] });
    try {
      reads({ ...source, ...weekly, event_cancelled_at: "2027-02-01T00:00:00Z" } as EditableEvent);
      await openCopy();
      await chooseDay("event-start", "Monday, March 15, 2027");
      await save();
      expect(jest.mocked(backend.addEventItem).mock.calls).toEqual([[added().id, "2027-03-22", { name: "Chili", needed: 2, everyDate: true }]]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("asks before closing when a co-host was removed", async () => {
    const alert = answerAlert("Keep editing");
    await openCopy();
    await fireEvent.press(screen.getByLabelText("Remove Person1 Last1"));
    await fireEvent.press(screen.getByLabelText("Cancel"));
    expect(alert).toHaveBeenCalledWith("Leave without saving?", expect.anything(), expect.anything());
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("asks for a date and adds nothing without one, and closes untouched without a question", async () => {
    const alert = answerAlert("Keep editing");
    await openCopy();
    await save();
    expect(screen.getByTestId("event-start-error").props.children).toBe("Choose a date.");
    expect(backend.addEvent).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("Cancel"));
    expect(alert).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalled();
  });

  it("saves the event, then its co-hosts, items and photo, and opens its page", async () => {
    await openCopy();
    await save();
    await chooseDay("event-start", "Monday, March 1, 2027");
    expect(screen.queryByTestId("event-start-error")).toBeNull();
    expect(screen.queryByText("No date")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Remove Person1 Last1"));
    await save();
    const { id } = added();
    expect(added()).toMatchObject({ title: "Harvest Dinner", start_time: "2027-03-02T01:00:00.000Z", end_time: "2027-03-02T02:30:00.000Z" });
    const [asked] = jest.mocked(backend.addEvent).mock.calls[0][3];
    expect(asked).toMatchObject({ prompt: "Allergies" });
    expect(asked.id).not.toBe("q1");
    expect(jest.mocked(backend.addCoHost).mock.calls).toEqual([[viewer, "g1", id, "p2"]]);
    expect(backend.setMembersAddItems).toHaveBeenCalledWith(id, true);
    expect(jest.mocked(backend.addEventItem).mock.calls).toEqual([
      [id, "2027-03-01", { name: "Chili", needed: 2, everyDate: false }],
      [id, "2027-03-01", { name: "Cake", needed: 1, everyDate: false }],
    ]);
    expect(backend.saveCoverPhoto).toHaveBeenCalledWith(viewer, "g1", id, { jpeg, shape: "wide" }, "A long table");
    expect(mockReplace).toHaveBeenCalledWith(`/g/g1/calendar/${id}`);
    expect(mockBack).not.toHaveBeenCalled();
    expect(takeCopyNotice(id)).toBeNull();
  });

  it("leaves one notice for the new page when an item and the photo weren't copied", async () => {
    jest.mocked(backend.addEventItem).mockResolvedValue({ ok: false, message: "No", code: "42501" });
    jest.mocked(backend.saveCoverPhoto).mockResolvedValue({ ok: false, message: "Couldn't upload the photo. Try again." });
    await openCopy();
    await chooseDay("event-start", "Monday, March 1, 2027");
    await save();
    expect(takeCopyNotice(added().id)).toBe("Event added, but not everything was copied. Check the event's page. Couldn't upload the photo. Try again.");
    expect(mockReplace).toHaveBeenCalled();
  });

  it("stays on the form after a failed save, and tries again as the same event", async () => {
    jest.mocked(backend.addEvent).mockResolvedValueOnce({ ok: false, message: "Couldn't add the event. Try again." });
    await openCopy();
    await chooseDay("event-start", "Monday, March 1, 2027");
    await save();
    expect(screen.getByText("Couldn't add the event. Try again.")).toBeTruthy();
    expect(backend.addEventItem).not.toHaveBeenCalled();
    await save();
    const [first, again] = jest.mocked(backend.addEvent).mock.calls.map((call) => call[2].id);
    expect(again).toBe(first);
    expect(backend.addEventItem).toHaveBeenCalledTimes(2);
  });

  it("shows Repeat until with no date, and its error until one is chosen", async () => {
    reads({ ...source, recurrence_frequency: "weekly", recurrence_end_mode: "until", recurrence_until: "2027-06-01T00:00:00.000Z" } as EditableEvent);
    await openCopy();
    expect(screen.getByLabelText("Repeat until, No date")).toBeTruthy();
    expect(screen.getByTestId("tell-group-switch").props.value).toBe(false);
    await chooseDay("event-start", "Monday, March 1, 2027");
    await save();
    expect(screen.getByText("Enter the date the event stops repeating.")).toBeTruthy();
    await chooseDay("event-until", "Monday, March 29, 2027");
    await save();
    expect(added()).toMatchObject({ recurrence_end_mode: "until", recurrence_until: "2027-03-30T00:00:00.000Z" });
    expect(jest.mocked(backend.addEventItem).mock.calls.map((call) => call[2].everyDate)).toEqual([true, false]);
  });

  it("sets No contact when the co-host who is the contact is removed", async () => {
    jest.mocked(backend.eventGettingThere).mockResolvedValue({ parking: null, entrance: null, accessibility: null, contact: null, contactId: "p1", phone: null });
    await openCopy();
    expect(screen.getByLabelText(/Contact on the day, Person1 Last1/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Remove Person1 Last1"));
    expect(screen.getByLabelText(/Contact on the day, No contact/)).toBeTruthy();
  });

  it("sets a contact who is only a co-host after the co-hosts", async () => {
    jest.mocked(backend.eventGettingThere).mockResolvedValue({ parking: null, entrance: null, accessibility: null, contact: null, contactId: "p1", phone: null });
    await openCopy();
    await chooseDay("event-start", "Monday, March 1, 2027");
    await save();
    expect(added().contact_profile_id).toBeNull();
    expect(jest.mocked(backend.saveGettingThere).mock.calls).toEqual([[viewer, "g1", added().id, { contact_profile_id: "p1" }]]);
    const [contactAt] = jest.mocked(backend.saveGettingThere).mock.invocationCallOrder;
    expect(contactAt).toBeGreaterThan(Math.max(...jest.mocked(backend.addCoHost).mock.invocationCallOrder));
  });

  it("shows the load error when a part couldn't be read, and no form for a deleted date", async () => {
    jest.mocked(backend.eventItems).mockRejectedValue(new ReadError("ref-1"));
    await openCopy();
    expect(screen.queryByTestId("event-title")).toBeNull();
    expect(screen.getByLabelText("Try again")).toBeTruthy();
    await screen.unmount();
    reads(source, { isDateGone: true });
    await openCopy();
    expect(screen.getByText("This event isn’t on the calendar any more.")).toBeTruthy();
  });

  it("is refused to someone who can't add events, without reading the event", async () => {
    await open(member, { groupId: "g1", copyOf: "e1" });
    expect(backend.event).not.toHaveBeenCalled();
    expect(screen.queryByTestId("event-title")).toBeNull();
  });

  it("has a Save at the end of the form on Android, whose top bar shows no words", async () => {
    await openCopy();
    expect(screen.queryByTestId("event-save")).toBeNull();
    await screen.unmount();
    const os = Platform.OS;
    Platform.OS = "android";
    try {
      await openCopy();
      await fireEvent.press(screen.getByTestId("event-save"));
      expect(screen.getByTestId("event-start-error").props.children).toBe("Choose a date.");
      // It waits for a photo on its way to the crop step.
      jest.mocked(pickPhoto).mockReturnValue(new Promise(() => {}));
      await fireEvent.press(screen.getByLabelText("Change cover photo"));
      expect(screen.getByTestId("event-save").props.accessibilityState).toMatchObject({ disabled: true });
    } finally {
      Platform.OS = os;
    }
  });
});
