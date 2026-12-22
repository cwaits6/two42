import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { EventDetail as EventDetailRead } from "@/data/backend";
import type { Event, GroupMembership, ReplySummary, RsvpStatus, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { publishReply, replyChanges } from "@/member/replyChanges";
import { backend } from "@/services";

import { EventDetail } from "./EventDetail";

jest.mock("@/services", () => ({ backend: { event: jest.fn(), setReply: jest.fn(), setHouseholdReply: jest.fn() } }));
jest.mock("./addToCalendar", () => ({ addToCalendar: jest.fn() }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("./calendar/EventManage", () => ({ EventManage: (props: object) => mockManage(props) }));

const mockManage = jest.fn((_props: object) => null);
const readEvent = jest.mocked(backend.event);
const setReply = jest.mocked(backend.setReply);
const setHouseholdReply = jest.mocked(backend.setHouseholdReply);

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
  hosts: { maker: null, coHosts: [] },
  access: { canEdit: false, canDelete: false },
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

describe("an event's hosts", () => {
  const ruth = { id: "u2", first_name: "Ruth", last_name: "Seedly", preferred_name: null, suffix: null, avatar_url: null };
  const isaac = { ...ruth, id: "u3", first_name: "Isaac" };

  it("names the person who made it, then its co-hosts", async () => {
    readEvent.mockResolvedValue({
      ...detail(null),
      hosts: { maker: { id: "u2", person: ruth }, coHosts: [{ id: "u3", person: isaac }] },
    });
    await show();
    expect(screen.getByText("Hosted by")).toBeTruthy();
    expect(screen.getAllByText(/Seedly$/).map((name) => name.props.children)).toEqual(["Ruth Seedly", "Isaac Seedly"]);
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
    return { event, groupName: "Group A", replies };
  };
  const me = { ...viewer, firstName: "Henry", lastName: "Mockingham" } as Viewer;
  const onReplied = jest.fn();
  const open = async (read: EventDetailRead) => {
    readEvent.mockResolvedValue(read);
    setHouseholdReply.mockResolvedValue({ ok: true });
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

  it("opens with only the member chosen and the household's answers summarized", async () => {
    await open(household("yes", "no"));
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
    await fireEvent.press(row("Chloe Mockingham"));
    expect(shown()).toEqual([]);
    await fireEvent.press(answer("Maybe"));
    await waitFor(() => expect(screen.getByText("Maybe: You and Chloe")).toBeTruthy());
    expect(setHouseholdReply).toHaveBeenCalledWith(me, event, ["me", "spouse"], "maybe");
    expect(shown()).toEqual(["Maybe"]);
    expect(screen.getByText("2 maybe")).toBeTruthy();
  });

  it("clears the shown answer for both", async () => {
    await open(household("yes", "yes"));
    await fireEvent.press(row("Chloe Mockingham"));
    expect(shown()).toEqual(["Going"]);
    await fireEvent.press(answer("Going"));
    await waitFor(() => expect(screen.queryByTestId("whos-coming")).toBeNull());
    expect(setHouseholdReply).toHaveBeenCalledWith(me, event, ["me", "spouse"], null);
    expect(screen.queryByTestId("household-summary")).toBeNull();
  });

  it("answers for the spouse alone, and tells Home and the List nothing about the member's own answer", async () => {
    await open(household("no", null));
    await fireEvent.press(row("You"));
    await fireEvent.press(row("Chloe Mockingham"));
    await fireEvent.press(answer("Going"));
    await waitFor(() => expect(screen.getByText("Going: Chloe")).toBeTruthy());
    expect(setHouseholdReply).toHaveBeenCalledWith(me, event, ["spouse"], "yes");
    expect(screen.getByText("Can’t go: You")).toBeTruthy();
    expect(coming()).not.toHaveTextContent(/Henry/);
    expect(replyChanges.get()).toMatchObject({ eventId: "potluck", date });
    expect(replyChanges.get()?.status).toBeUndefined();
    expect(onReplied).not.toHaveBeenCalled();
  });

  it("turns the answers off and says why when nobody is chosen", async () => {
    await open(household("yes", null));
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
    setHouseholdReply.mockResolvedValue({ ok: false, message: "Couldn't save your reply. Try again." });
    await fireEvent.press(row("Chloe Mockingham"));
    await fireEvent.press(answer("Maybe"));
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
