import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import type { EventDetail as EventDetailRead } from "@/data/backend";
import type { Event, GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { publishReply, replyChanges } from "@/member/replyChanges";
import { backend } from "@/services";

import { EventDetail } from "./EventDetail";

jest.mock("@/services", () => ({ backend: { event: jest.fn(), setReply: jest.fn() } }));
jest.mock("./addToCalendar", () => ({ addToCalendar: jest.fn() }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));

const readEvent = jest.mocked(backend.event);
const setReply = jest.mocked(backend.setReply);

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
  replies: { going: mine === "yes" ? 1 : 0, maybe: 0, goingNames: [], maybeNames: [], mine },
});

async function show() {
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <EventDetail eventId="potluck" occurrence={null} />
    </GroupContext.Provider>,
  );
  await screen.findByText("Potluck Dinner");
}

beforeEach(() => {
  jest.clearAllMocks();
  replyChanges.set(null);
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
