import { fireEvent, render, screen } from "@testing-library/react-native";

import { ReadError } from "@/data/backend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { cancelledEventHref, CancelledEvents } from "./CancelledEvents";

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock("expo-router", () => ({ useFocusEffect: () => {}, useRouter: () => ({ push: mockPush, back: mockBack }) }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/services", () => ({ backend: { cancelledEvents: jest.fn() } }));

const ZONE = "America/New_York";
const viewer = { userId: "u1", orgId: "o1", timeZone: ZONE } as Viewer;
const group = { groupId: "g1", name: "Tuesday group", isLeader: true, permissions: [], color: "#B85C38" } as GroupMembership;
const read = jest.mocked(backend.cancelledEvents);
const row = { event_id: "s1", occurrence_date: "2026-11-10", group_id: "g1", title: "Weekly study", starts_at: "2026-11-11T00:00:00Z", is_every_date: true };

const show = (all = false) =>
  render(
    <GroupContext.Provider value={{ viewer, group }}>
      <CancelledEvents all={all} />
    </GroupContext.Provider>,
  );

beforeEach(() => jest.clearAllMocks());

it("lists what can be restored, and opens its page on the calendar", async () => {
  read.mockResolvedValue([row]);
  await show();
  expect(await screen.findByText("Every date · next was Tue, Nov 10")).toBeTruthy();
  await fireEvent.press(screen.getByTestId("cancelled-event-Weekly study"));
  expect(read).toHaveBeenCalledWith(viewer, "g1");
  expect(mockBack.mock.invocationCallOrder[0]).toBeLessThan(mockPush.mock.invocationCallOrder[0]);
  expect(mockPush).toHaveBeenCalledWith(`/g/g1/calendar/s1?occurrence=${encodeURIComponent(row.starts_at)}`);
});

it("says when nothing is left, and asks for every group in the calendar for all of them", async () => {
  read.mockResolvedValue([]);
  await show(true);
  expect(await screen.findByText("No cancelled events.")).toBeTruthy();
  expect(read).toHaveBeenCalledWith(viewer, null);
});

it("says when the list couldn't be read, and tries again", async () => {
  read.mockRejectedValueOnce(new ReadError("ref-1")).mockResolvedValue([row]);
  await show();
  expect(await screen.findByText("Couldn’t load cancelled events.")).toBeTruthy();
  await fireEvent.press(screen.getByText("Try again"));
  expect(await screen.findByText("Weekly study")).toBeTruthy();
});

it("opens a date moved to another day by the day it had, and another group's inside the tabs' own", () => {
  expect(cancelledEventHref("g1", { ...row, occurrence_date: "2026-11-08", group_id: "g2" }, ZONE)).toBe(
    `/g/g1/calendar/in/g2/s1?occurrence=${encodeURIComponent("2026-11-08T17:00:00.000Z")}`,
  );
});
