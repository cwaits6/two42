import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import Home from "@/app/(member)/g/[groupId]/(home)/index";
import { NOT_CANCELLED } from "@/data/cancelledEvents";
import type { GroupHomeReads } from "@/data/homeReads";
import type { Event, GroupMembership, PrayerWallRow, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { publishReply, replyChanges } from "@/member/replyChanges";
import { announcementSession } from "@/screens/announcements/announcementSession";
import { publishEventChange } from "@/screens/calendar/eventChanges";
import { lessonSession } from "@/screens/lessons/lessonSession";
import { setBlocked } from "@/screens/messages/blocks";
import { backend } from "@/services";
import { NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";
import { openWeb } from "@/shared/openWeb";
import { NO_SPOTS_READ } from "@/shared/spots";
import { dayKey } from "@/shared/zone";

const mockNavigate = jest.fn();
const mockPush = jest.fn();

// Home has focus from the mount to the unmount.
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual("react");
  return {
    useRouter: () => ({ navigate: mockNavigate, push: mockPush }),
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  };
});
jest.mock("@/screens/TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/screens/AllGroupsHome", () => ({ AllGroupsHome: () => null }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: [] }) }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn(async () => {}) }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: () => "signed", usePhotoLink: () => null }));
jest.mock("@/services", () => ({
  backend: {
    groupHome: jest.fn(),
    setReply: jest.fn(),
    formEventIds: jest.fn(async () => []),
    setPraying: jest.fn(),
    nextSupper: jest.fn(),
    servingHome: jest.fn(),
    groupToDo: jest.fn(),
    blockPerson: jest.fn(async () => ({ ok: true })),
  },
  activeGroup: { allGroups: { get: () => false, subscribe: () => () => {} } },
}));

const groupHome = jest.mocked(backend.groupHome);
const setReply = jest.mocked(backend.setReply);
const nextSupper = jest.mocked(backend.nextSupper);
const servingHome = jest.mocked(backend.servingHome);
const groupToDo = jest.mocked(backend.groupToDo);

const ZONE = "America/New_York";
const HOUR = 3_600_000;
const fromNow = (ms: number) => new Date(Date.now() + ms).toISOString();

const viewer: Viewer = {
  userId: "me",
  orgId: "o1",
  role: "member",
  firstName: "Henry",
  preferredName: null,
  lastName: "Mockingham",
  suffix: null,
  timeZone: ZONE,
  churchName: "Sample Organization",
  setupCompleted: true,
};
let group: GroupMembership;
const MEMBER: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };

function event(over: Partial<Event> & { id: string; start_time: string }): Event {
  return {
    group_id: "g1",
    title: over.id,
    description: null,
    location: null,
    end_time: null,
    calendar_id: null,
    is_rsvp_enabled: true,
    show_attendee_list: true,
    chat_enabled: false,
    recurrence_frequency: null,
    recurrence_interval: 1,
    recurrence_end_mode: null,
    recurrence_count: null,
    recurrence_until: null,
    series_id: null,
    series_occurrence_date: null,
    series_home_date: null,
    meeting_url: null,
    meeting_id: null,
    meeting_passcode: null,
    meeting_show_on_dashboard: false,
    meeting_lead_minutes: 15,
    reminder_days_before: 1,
    ...NO_HEAD_COUNT_SETTINGS,
    ask_food_needs: false,
    spot_limit: null,
    reply_by: null,
    cover_photo_url: null,
    cover_photo_shape: null,
    cover_photo_description: null,
    ...NOT_CANCELLED,
    ...over,
  };
}

function reads(over: Partial<GroupHomeReads> = {}): GroupHomeReads {
  return {
    events: [],
    removals: [],
    rsvps: [],
    formEventIds: [],
    spots: NO_SPOTS_READ,
    lessonCount: 0,
    people: [],
    households: [],
    roster: [],
    signups: [],
    lessons: [],
    announcements: [],
    answeredPrayers: [],
    hasOpenPrayer: false,
    openPrayers: [],
    failed: {},
    ...over,
  };
}

const potluck = event({ id: "potluck", title: "Potluck Dinner", start_time: fromNow(48 * HOUR), location: "Fellowship Hall" });
const potluckDay = dayKey(potluck.start_time, ZONE);

async function show(home: GroupHomeReads) {
  groupHome.mockResolvedValue(home);
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <Home />
    </GroupContext.Provider>,
  );
  await waitFor(() => expect(screen.queryByLabelText("Loading your group")).toBeNull());
}

const selected = (label: string) => screen.getByLabelText(label).props.accessibilityState.selected as boolean;

beforeEach(() => {
  jest.clearAllMocks();
  nextSupper.mockResolvedValue(null);
  servingHome.mockResolvedValue([]);
  groupToDo.mockResolvedValue([]);
  group = MEMBER;
  replyChanges.set(null);
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

// Every row and button of Home opens a page of the app.
afterEach(() => expect(openWeb).not.toHaveBeenCalled());

describe("one group's Home", () => {
  const greeters = { teamId: "t1", title: "Greeters needs you", detail: "2 open dates", signedUp: false, href: "" };

  it("shows a serving card that opens the team", async () => {
    servingHome.mockResolvedValue([greeters]);
    await show(reads({ events: [potluck] }));
    expect(await screen.findByText("Greeters needs you")).toBeTruthy();
    await fireEvent.press(screen.getByText("See open dates"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/serving/t1", { withAnchor: true });
  });

  it("shows a serving card when the group has nothing else", async () => {
    servingHome.mockResolvedValue([greeters]);
    await show(reads());
    expect(await screen.findByText("Greeters needs you")).toBeTruthy();
    expect(screen.getByText("No upcoming events.")).toBeTruthy();
  });

  it("shows an event's cover photo small on its row, read with the row, and leaves a row without one as it was", async () => {
    const photo = { cover_photo_url: "u", cover_photo_shape: "card", cover_photo_description: "An invitation" };
    await show(reads({ events: [{ ...potluck, ...photo }, { ...potluck, id: "plain", title: "Plain Dinner" }] }));
    expect(screen.getAllByTestId("cover-thumb-card", { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.getByLabelText(/Potluck Dinner, .*Fellowship Hall, An invitation$/)).toBeTruthy();
    expect(screen.getByLabelText(/Plain Dinner, .*Fellowship Hall$/)).toBeTruthy();
  });

  it("replies from a This week row, shows the answer, and tells the event's page", async () => {
    setReply.mockResolvedValue({ ok: true });
    await show(reads({ events: [potluck] }));
    expect(screen.getByText("Potluck Dinner")).toBeTruthy();
    expect(selected("Going")).toBe(false);

    await fireEvent.press(screen.getByLabelText("Going"));
    await waitFor(() => expect(selected("Going")).toBe(true));
    expect(setReply).toHaveBeenCalledWith(viewer, expect.objectContaining({ id: "potluck" }), "yes");
    expect(replyChanges.get()).toMatchObject({ eventId: "potluck", date: potluckDay, status: "yes" });
  });

  it("opens the event with Going picked, and saves nothing, when its form has something to answer", async () => {
    await show(reads({ events: [potluck], formEventIds: ["potluck"] }));
    // Each tap has its own address, so one for an event already open there starts its answer over.
    const tappedAt = Date.now();
    const clock = jest.spyOn(Date, "now").mockReturnValue(tappedAt);
    await fireEvent.press(screen.getByLabelText("Going"));
    clock.mockReturnValue(tappedAt + 1);
    await fireEvent.press(screen.getByLabelText("Going"));
    clock.mockRestore();
    const [first, second] = mockNavigate.mock.calls.map(([href]) => href as string);
    expect(first).toMatch(/potluck.*answer=yes&tap=\d+$/);
    expect(second).toMatch(/potluck.*answer=yes&tap=\d+$/);
    expect(second).not.toBe(first);
    expect(setReply).not.toHaveBeenCalled();
    expect(selected("Going")).toBe(false);
    setReply.mockResolvedValue({ ok: true });
    await fireEvent.press(screen.getByLabelText("Maybe"));
    await waitFor(() => expect(selected("Maybe")).toBe(true));
    expect(setReply).toHaveBeenCalledWith(viewer, expect.objectContaining({ id: "potluck" }), "maybe");
  });

  it("opens the event when it has come to need its form since Home loaded", async () => {
    await show(reads({ events: [potluck] }));
    jest.mocked(backend.formEventIds).mockResolvedValueOnce(["potluck"]);
    await fireEvent.press(screen.getByLabelText("Going"));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(expect.stringMatching(/potluck.*answer=yes&tap=\d+$/)));
    expect(setReply).not.toHaveBeenCalled();
    expect(selected("Going")).toBe(false);
  });

  it("clears the reply when the chosen answer is tapped again", async () => {
    setReply.mockResolvedValue({ ok: true });
    await show(
      reads({ events: [potluck], rsvps: [{ event_id: "potluck", user_id: "me", status: "maybe", occurrence_date: potluckDay, waiting_order: null, from_series: false }] }),
    );
    expect(selected("Maybe")).toBe(true);
    await fireEvent.press(screen.getByLabelText("Maybe"));
    await waitFor(() => expect(selected("Maybe")).toBe(false));
    expect(setReply).toHaveBeenCalledWith(viewer, expect.objectContaining({ id: "potluck" }), null);
  });

  it("keeps the row as it was and says so when the reply is refused", async () => {
    setReply.mockResolvedValue({ ok: false, message: "Couldn't save your reply. Try again." });
    await show(reads({ events: [potluck] }));
    await fireEvent.press(screen.getByLabelText("Can’t go"));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Not saved", "Couldn't save your reply. Try again."));
    expect(selected("Can’t go")).toBe(false);
    expect(replyChanges.get()).toBeNull();
  });

  it("shows a reply saved on the event's page", async () => {
    await show(reads({ events: [potluck] }));
    await act(async () => publishReply({ eventId: "potluck", date: potluckDay, status: "no" }));
    expect(selected("Can’t go")).toBe(true);
    await act(async () => publishReply({ eventId: "another", date: potluckDay, status: "yes" }));
    expect(selected("Going")).toBe(false);
  });

  it("marks the date the member is serving, and opens the event from its row", async () => {
    await show(
      reads({
        events: [potluck],
        signups: [{ team_id: "t1", service_date: potluckDay, teams: { name: "Greeters" }, serving_signup_attendees: [{ profile_id: "me" }] }],
      }),
    );
    expect(screen.getByText("You’re serving")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/Potluck Dinner/));
    expect(mockNavigate).toHaveBeenCalledWith(`/g/g1/calendar/potluck?occurrence=${encodeURIComponent(potluck.start_time)}`);
  });

  it("says an ended meeting has ended and opens the recording in Lessons", async () => {
    const ended = event({
      id: "call",
      title: "Midweek Check-in",
      start_time: fromNow(-2 * HOUR),
      end_time: fromNow(-1 * HOUR),
      meeting_url: "https://zoom.us/j/1",
      meeting_show_on_dashboard: true,
    });
    await show(reads({ events: [ended], lessonCount: 1 }));
    expect(screen.getByText("This event has ended")).toBeTruthy();
    expect(screen.getByText("Missed it? The recording is posted to Lessons.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Watch the recording"));
    expect(mockNavigate).toHaveBeenCalledWith("/g/g1/lessons");
  });

  it("offers the Join button only for an event set to show it on Home", async () => {
    const live = event({ id: "call", title: "Call", start_time: fromNow(-HOUR / 2), end_time: fromNow(HOUR), meeting_url: "https://zoom.us/j/1" });
    await show(reads({ events: [{ ...live, meeting_show_on_dashboard: true }] }));
    expect(screen.getByText("Starting now")).toBeTruthy();
    expect(screen.getByLabelText("Join on Zoom")).toBeTruthy();
    await screen.unmount();

    await show(reads({ events: [live] }));
    expect(screen.queryByText("Starting now")).toBeNull();
    expect(screen.queryByLabelText("Join on Zoom")).toBeNull();
  });

  it("tells how to join a meeting that has an ID and no link", async () => {
    const live = event({
      id: "call",
      start_time: fromNow(-HOUR / 2),
      end_time: fromNow(HOUR),
      meeting_id: "123 456",
      meeting_passcode: "777",
      meeting_show_on_dashboard: true,
    });
    await show(reads({ events: [live] }));
    expect(screen.getByText("Open your meeting app and enter the meeting ID and passcode.")).toBeTruthy();
    expect(screen.getByText("Meeting ID 123 456 · Passcode 777")).toBeTruthy();
  });

  it("shows a deleted date, the week's birthdays, and each kind of new thing", async () => {
    const sundays = event({ id: "sundays", title: "Sunday morning", start_time: fromNow(-21 * 24 * HOUR), recurrence_frequency: "weekly" });
    const next = fromNow(3 * 24 * HOUR);
    const tomorrow = new Date(Date.now() + 24 * HOUR);
    await show(
      reads({
        events: [
          sundays,
          event({ id: "gone", title: "Sunday morning", start_time: next, series_id: "sundays", series_occurrence_date: next, is_cancelled: true }),
        ],
        people: [
          { id: "ava", first_name: "Ava", last_name: "Sampleton", preferred_name: null, family_id: null, birth_month: tomorrow.getUTCMonth() + 1, birth_day: tomorrow.getUTCDate() },
          { id: "ethan", first_name: "Ethan", last_name: "Placeholder", preferred_name: null, family_id: null, birth_month: null, birth_day: null },
        ] as GroupHomeReads["people"],
        roster: [
          { profile_id: "ava", joined_at: "2020-01-01T00:00:00Z" },
          { profile_id: "ethan", joined_at: fromNow(-5 * HOUR) },
        ],
        lessonCount: 1,
        lessons: [{ id: "l1", title: "No Condemnation", video_url: "https://example.test/v", lecture_date: null, scripture_reference: "Romans 8:1–17", created_at: fromNow(-30 * HOUR) }],
        answeredPrayers: [
          { id: "p1", body: "The surgery went well.", is_anonymous: false, first_name: "Grace", last_name: "Testwell", preferred_name: null, answered_at: fromNow(-10 * HOUR) } as GroupHomeReads["answeredPrayers"] extends (infer R)[] | null ? R : never,
        ],
      }),
    );
    expect(screen.getByText(/^No Sunday morning on /)).toBeTruthy();
    expect(screen.getByText("Birthday this week")).toBeTruthy();
    expect(screen.getByText("Ava Sampleton")).toBeTruthy();
    expect(screen.getByText("New in the group")).toBeTruthy();
    expect(screen.getByText("Ethan Placeholder joined")).toBeTruthy();
    expect(screen.getByText(/^NEW TO THE GROUP · /)).toBeTruthy();
    expect(screen.getByText(/^PRAYER ANSWERED · /)).toBeTruthy();
    expect(screen.getByText("The surgery went well.")).toBeTruthy();
    expect(screen.getByText("LESSON")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("home-new-lesson"));
    expect(mockNavigate).toHaveBeenCalledWith("/g/g1/lessons/l1");
    await fireEvent.press(screen.getByTestId("home-birthday"));
    expect(mockNavigate).toHaveBeenCalledWith("/g/g1/directory");
  });

  it("shows the newest open request that is someone else's, and hides Prayer when there is none", async () => {
    const request = { id: "r1", group_id: "g1", body: "Pray for Ruth.", first_name: "Zoe", last_name: "Dummyfield", created_at: fromNow(-HOUR), praying_count: 0 } as PrayerWallRow;
    await show(reads({ events: [potluck], openPrayers: [request], hasOpenPrayer: true }));
    expect(screen.getByText("Pray for Ruth.")).toBeTruthy();
    await screen.unmount();

    await show(reads({ events: [potluck], hasOpenPrayer: true }));
    expect(screen.queryByText("Prayer")).toBeNull();
  });

  it("drops a blocked person's request when Home can't be read again after the block", async () => {
    const request = { id: "r1", group_id: "g1", body: "Pray for Ruth.", first_name: "Zoe", last_name: "Dummyfield", created_at: fromNow(-HOUR), praying_count: 0 } as PrayerWallRow;
    await show(reads({ events: [potluck], openPrayers: [request], hasOpenPrayer: true }));
    expect(screen.getByText("Pray for Ruth.")).toBeTruthy();
    groupHome.mockRejectedValue(new Error("offline"));
    await act(async () => {
      await setBlocked(viewer, { id: "zoe", firstName: "Zoe" }, true);
    });
    await waitFor(() => expect(screen.queryByText("Pray for Ruth.")).toBeNull());
    expect(screen.getByText(/Couldn’t load your group/)).toBeTruthy();
  });

  it("fails each section on its own, with the reference it was logged under", async () => {
    await show(
      reads({
        events: null,
        people: null,
        households: null,
        openPrayers: null,
        hasOpenPrayer: null,
        answeredPrayers: null,
        failed: { events: "REF-EVENTS", directory: "REF-PEOPLE", prayer: "REF-PRAYER" },
      }),
    );
    expect(screen.getByText("Couldn’t load this week’s events.")).toBeTruthy();
    expect(screen.getByText("Couldn’t load birthdays and anniversaries.")).toBeTruthy();
    expect(screen.getByText("Couldn’t load what’s new in the group.")).toBeTruthy();
    expect(screen.getByText("Couldn’t load prayer requests.")).toBeTruthy();
    expect(screen.getByText("Reference: REF-EVENTS")).toBeTruthy();
    expect(screen.getByText("Reference: REF-PRAYER")).toBeTruthy();
    expect(screen.getAllByText("Reference: REF-PEOPLE")).toHaveLength(2);
  });

  it("says so in the web's words when the group has nothing at all", async () => {
    await show(reads());
    expect(screen.getByText("No upcoming events.")).toBeTruthy();
    expect(screen.getByText("No announcements yet.")).toBeTruthy();
    expect(screen.getByText("No prayer requests yet.")).toBeTruthy();
  });

  it("says the week is empty when the group's events are further off", async () => {
    await show(reads({ events: [event({ id: "later", start_time: fromNow(20 * 24 * HOUR) })] }));
    expect(screen.getByText("Nothing on the calendar this week.")).toBeTruthy();
    // Nothing is new, but the heading stays for its link to older announcements.
    expect(screen.getByText("New in the group")).toBeTruthy();
    await fireEvent.press(screen.getByText("All announcements"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/announcements");
  });
});

describe("Home's To do", () => {
  const join = { kind: "join" as const, key: "join", title: "2 people asked to join", detail: "Approve or decline", href: "/g/g1/settings/requests" };
  const dates = {
    kind: "serving" as const,
    key: "serving-t1",
    title: "Greeters has 2 open dates",
    detail: "Next is Sun, Dec 13",
    href: "/g/g1/serving/t1",
  };
  const drafts = { kind: "announcement" as const, key: "announcement", title: "1 announcement to publish", detail: "Picnic", href: "/g/g1/announcements", draftId: "d1" };
  const picnic = { id: "d1", group_id: "g1", title: "Picnic", content: "", published_at: fromNow(-HOUR), created_at: fromNow(-HOUR) };

  it("lists what is waiting, each row opening where it is done", async () => {
    group = { ...MEMBER, isLeader: true };
    groupToDo.mockResolvedValue([join, dates, drafts]);
    await show(reads({ events: [potluck] }));
    expect(await screen.findByText("To do")).toBeTruthy();
    expect(groupToDo).toHaveBeenCalledWith(viewer, group);
    await fireEvent.press(screen.getByLabelText("2 people asked to join, Approve or decline"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/settings/requests", { withAnchor: true });
    await fireEvent.press(screen.getByLabelText("Greeters has 2 open dates, Next is Sun, Dec 13"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/serving/t1", { withAnchor: true });
    await fireEvent.press(screen.getByLabelText("1 announcement to publish, Picnic"));
    expect(mockNavigate).toHaveBeenLastCalledWith("/g/g1/announcements/edit/d1");
  });

  it("opens Drafts and scheduled when more than one draft waits", async () => {
    group = { ...MEMBER, isLeader: true };
    groupToDo.mockResolvedValue([{ ...drafts, title: "2 announcements to publish", draftId: undefined }]);
    await show(reads({ events: [potluck] }));
    await fireEvent.press(await screen.findByLabelText("2 announcements to publish, Picnic"));
    expect(mockNavigate).toHaveBeenLastCalledWith("/g/g1/announcements/drafts");
  });

  it("takes a published draft off the list, and shows it as new, without a pull", async () => {
    group = { ...MEMBER, isLeader: true };
    groupToDo.mockResolvedValue([drafts]);
    await show(reads({ events: [potluck] }));
    expect(await screen.findByText("1 announcement to publish")).toBeTruthy();
    groupToDo.mockResolvedValue([]);
    groupHome.mockResolvedValue(reads({ events: [potluck], announcements: [picnic] }));
    await act(async () => announcementSession.wrote("g1", { kind: "success", text: "Announcement published." }));
    await waitFor(() => expect(screen.getByTestId("home-new-announcement")).toBeTruthy());
    expect(screen.getByText("Picnic")).toBeTruthy();
    expect(screen.queryByText("1 announcement to publish")).toBeNull();
    expect(screen.getByText("Announcement published.")).toBeTruthy();
  });

  it("gives a member who can answer a team's requests a row that opens the team's page", async () => {
    groupToDo.mockResolvedValue([
      { kind: "team-request", key: "team-request-t1", title: "1 person asked to join Greeters", detail: "Approve or decline", href: "/g/g1/serving/t1" },
    ]);
    await show(reads({ events: [potluck] }));
    await fireEvent.press(await screen.findByLabelText("1 person asked to join Greeters, Approve or decline"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/serving/t1", { withAnchor: true });
    expect(screen.getByTestId("todo-team-request-t1")).toBeTruthy();
  });

  it("shows nothing with nothing waiting", async () => {
    await show(reads({ events: [potluck] }));
    await waitFor(() => expect(groupToDo).toHaveBeenCalled());
    expect(screen.queryByText("To do")).toBeNull();
  });

  it("says when the list couldn't be read, and leaves the rest of Home", async () => {
    groupToDo.mockRejectedValue(Object.assign(new Error("read failed"), { reference: "REF42" }));
    await show(reads({ events: [potluck] }));
    expect(await screen.findByText("Couldn’t load your to do list.")).toBeTruthy();
    expect(screen.getByText("Potluck Dinner")).toBeTruthy();
  });

  it("offers a leader of an empty group Add event and Add announcement, each above Home", async () => {
    group = { ...MEMBER, isLeader: true };
    await show(reads());
    await fireEvent.press(screen.getByText("Add event"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/add-event");
    await fireEvent.press(screen.getByText("Add announcement"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/announcements/new");
  });

  it("shows an event and an announcement added from Home without a pull", async () => {
    group = { ...MEMBER, isLeader: true };
    await show(reads());
    groupHome.mockResolvedValue(reads({ events: [potluck] }));
    await act(async () => publishEventChange("saved"));
    expect(await screen.findByText("Potluck Dinner")).toBeTruthy();
    groupHome.mockResolvedValue(reads({ events: [potluck], announcements: [picnic] }));
    await act(async () => announcementSession.wrote("g1", null));
    expect(await screen.findByText("Picnic")).toBeTruthy();
  });

  it("drops a deleted lesson without a pull", async () => {
    const grace = { id: "l1", title: "Grace", video_url: "https://example.test/v", lecture_date: null, scripture_reference: null, created_at: fromNow(-HOUR) };
    await show(reads({ lessonCount: 1, lessons: [grace] }));
    expect(screen.getByText("Grace")).toBeTruthy();
    groupHome.mockResolvedValue(reads({ events: [potluck] }));
    await act(async () => lessonSession.wrote("g1", { kind: "success", text: "Lesson deleted." }, "/g/g1"));
    await waitFor(() => expect(screen.queryByText("Grace")).toBeNull());
    expect(screen.getByText("Lesson deleted.")).toBeTruthy();
  });

  it("leaves a lesson's line to the page the form closed to, when that isn't Home", async () => {
    await show(reads());
    await act(async () => lessonSession.wrote("g1", { kind: "success", text: "Lesson saved." }));
    expect(screen.queryByText("Lesson saved.")).toBeNull();
    await act(async () => lessonSession.wrote("g1", { kind: "success", text: "Lesson deleted." }, "/g/g1/group/lessons"));
    expect(screen.queryByText("Lesson deleted.")).toBeNull();
  });

  it("says what the form did, only for its own group, and drops the line once Home is left", async () => {
    group = { ...MEMBER, isLeader: true };
    await show(reads());
    await act(async () => announcementSession.wrote("g2", { kind: "success", text: "Draft saved." }));
    expect(screen.queryByText("Draft saved.")).toBeNull();
    await act(async () => announcementSession.wrote("g1", { kind: "success", text: "Draft saved." }));
    expect(screen.getByText("Draft saved.")).toBeTruthy();
    await act(async () => lessonSession.wrote("g1", { kind: "success", text: "Lesson deleted." }));
    await screen.unmount();
    expect(announcementSession.get().notice).toBeNull();
    expect(lessonSession.get().notice).toBeNull();
  });

  it("offers neither to someone who manages the calendar and announcements but doesn't lead the group", async () => {
    group = { ...MEMBER, permissions: ["calendar", "announcements"] };
    await show(reads());
    expect(screen.queryByText("Add event")).toBeNull();
    expect(screen.queryByText("Add announcement")).toBeNull();
  });

  it("offers a member of an empty group neither", async () => {
    await show(reads());
    expect(screen.queryByText("Add event")).toBeNull();
    expect(screen.queryByText("Add announcement")).toBeNull();
  });

  describe("with nothing this week and nothing new, in a group that has more", () => {
    const quiet = () => reads({ events: [event({ id: "later", start_time: fromNow(20 * 24 * HOUR) })] });

    it.each([
      ["a member", []],
      ["someone who manages the calendar and announcements but doesn't lead the group", ["calendar", "announcements"]],
    ] as [string, GroupMembership["permissions"]][])("offers %s neither", async (_who, permissions) => {
      group = { ...MEMBER, permissions };
      await show(quiet());
      expect(screen.getByText("Nothing on the calendar this week.")).toBeTruthy();
      expect(screen.getByText("New in the group")).toBeTruthy();
      expect(screen.queryByText("Add event")).toBeNull();
      expect(screen.queryByText("Add announcement")).toBeNull();
    });

    it("offers a leader both, each above Home", async () => {
      group = { ...MEMBER, isLeader: true };
      await show(quiet());
      expect(screen.getByText("Nothing on the calendar this week.")).toBeTruthy();
      await fireEvent.press(screen.getByText("Add event"));
      expect(mockPush).toHaveBeenLastCalledWith("/g/g1/add-event");
      await fireEvent.press(screen.getByText("Add announcement"));
      expect(mockPush).toHaveBeenLastCalledWith("/g/g1/announcements/new");
    });
  });
});

describe("a limited event on Home", () => {
  const canoe = { ...potluck, id: "canoe", title: "Canoe Trip", spot_limit: 3 };
  const key = { event_id: "canoe", occurrence_date: potluckDay };
  const full = { spots: [{ ...key, taken: 3, waiting: 0 }], positions: [], hostedIds: [] };

  it("reads Home again after a Going and shows its place on the waiting list", async () => {
    setReply.mockResolvedValue({ ok: true });
    await show(reads({ events: [canoe], spots: full }));
    expect(screen.getByText("Full")).toBeTruthy();
    groupHome.mockResolvedValue(
      reads({
        events: [canoe],
        rsvps: [{ ...key, user_id: "me", status: "yes", waiting_order: 1, from_series: false }],
        spots: { ...full, positions: [{ ...key, profile_id: "me", first_name: "Henry", position: 1, from_series: false }] },
      }),
    );
    await fireEvent.press(screen.getByLabelText("Going"));
    await waitFor(() => expect(screen.getByText("You’re number 1 on the waiting list.")).toBeTruthy());
    expect(screen.queryByText("You’re going.")).toBeNull();
    expect(groupHome).toHaveBeenCalledTimes(2);
  });

  it("reads Home again and says why when the reply is refused", async () => {
    setReply.mockResolvedValue({ ok: false, message: "Replies are closed for this date. You can still change to Can't go." });
    await show(reads({ events: [canoe], spots: full }));
    await fireEvent.press(screen.getByLabelText("Going"));
    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith("Not saved", "Replies are closed for this date. You can still change to Can't go."),
    );
    expect(groupHome).toHaveBeenCalledTimes(2);
    expect(selected("Going")).toBe(false);
  });
});

describe("a monthly event on Home answered for every date", () => {
  const supper = { ...potluck, id: "supper", title: "Monthly supper", recurrence_frequency: "monthly" as const };
  const row = (status: "yes" | "no", from_series: boolean) => ({
    event_id: "supper", user_id: "me", status, occurrence_date: potluckDay, waiting_order: null, from_series,
  });

  it("says where the answer comes from, and leaves it alone when it is tapped", async () => {
    await show(reads({ events: [supper], rsvps: [row("yes", true)] }));
    expect(screen.getByText("From your answer for every date")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Going"));
    expect(setReply).not.toHaveBeenCalled();
    expect(screen.queryByText("Every date")).toBeNull();
  });

  it("reads Home again when the date's own answer is cleared, or one for every date is saved elsewhere", async () => {
    setReply.mockResolvedValue({ ok: true });
    await show(reads({ events: [supper], rsvps: [row("no", false)] }));
    groupHome.mockResolvedValue(reads({ events: [supper], rsvps: [row("yes", true)] }));
    await fireEvent.press(screen.getByLabelText("Can’t go"));
    await waitFor(() => expect(screen.getByText("From your answer for every date")).toBeTruthy());
    expect(replyChanges.get()).toMatchObject({ eventId: "supper", date: null });
    groupHome.mockResolvedValue(reads({ events: [supper] }));
    await act(async () => publishReply({ eventId: "supper", date: null }));
    await waitFor(() => expect(screen.queryByText("From your answer for every date")).toBeNull());
  });
});
