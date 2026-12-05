import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useIsFocused, useRouter } from "expo-router";
import { DateTime } from "luxon";

import type { Event, GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { PeriodView } from "./PeriodView";
import { useDeviceWeekStart } from "./weekStart";

jest.mock("expo-router", () => ({ useRouter: jest.fn(), useIsFocused: jest.fn(() => true) }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/services", () => ({ backend: { eventsBetween: jest.fn() } }));
jest.mock("./weekStart", () => ({ useDeviceWeekStart: jest.fn(() => 0) }));
jest.mock("@/screens/EventDetail", () => ({ EventDetail: () => null }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

const ZONE = "America/New_York";
const viewer = { userId: "u1", orgId: "o1", timeZone: ZONE } as Viewer;
const group = { groupId: "g1", name: "Tuesday group", isLeader: false, permissions: [], color: "#B85C38" } as GroupMembership;
const push = jest.fn();
jest.mocked(useRouter).mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
jest.mocked(useIsFocused).mockReturnValue(true);

// The 10th of this month at 7:00 PM, a date the month view always shows.
const tenth = DateTime.now().setZone(ZONE).startOf("month").plus({ days: 9 }).set({ hour: 19 });
const study = { id: "s1", title: "Weekly study", start_time: tenth.toUTC().toISO()!, end_time: null, location: null } as Event;

// The 12th at 7:00 PM through noon on the 14th.
const twelfth = tenth.plus({ days: 2 });
const retreat = {
  id: "r1",
  title: "Retreat",
  start_time: twelfth.toUTC().toISO()!,
  end_time: twelfth.plus({ days: 2 }).set({ hour: 12 }).toUTC().toISO()!,
  location: null,
} as Event;

async function renderMonth(events: Event[] = [study]) {
  jest.mocked(backend.eventsBetween).mockResolvedValue(events);
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <PeriodView unit="month" viewSwitch={null} />
    </GroupContext.Provider>,
  );
  await act(async () => {});
}

beforeEach(() => {
  jest.mocked(backend.eventsBetween).mockClear();
  jest.mocked(useDeviceWeekStart).mockReturnValue(0);
});

describe("the month view", () => {
  it("reads the weeks it shows and marks the day that has an event", async () => {
    await renderMonth();
    const [, , from, to] = jest.mocked(backend.eventsBetween).mock.calls[0];
    expect(DateTime.fromJSDate(from, { zone: ZONE }).weekday).toBe(7);
    expect((to.getTime() - from.getTime()) / 86_400_000).toBeGreaterThanOrEqual(28);
    expect(screen.getByLabelText(new RegExp(`${tenth.toFormat("LLLL d")}, 1 event$`))).toBeTruthy();
  });

  it("lists a day's events when it is tapped, and opens one on its date", async () => {
    await renderMonth();
    await fireEvent.press(screen.getByLabelText(new RegExp(`${tenth.toFormat("LLLL d")}, 1 event$`)));
    await fireEvent.press(screen.getByText("Weekly study"));
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/s1?occurrence=${encodeURIComponent(study.start_time)}`);
  });

  it("starts its weeks on the phone's first day of the week", async () => {
    jest.mocked(useDeviceWeekStart).mockReturnValue(1);
    await renderMonth();
    const [, , from] = jest.mocked(backend.eventsBetween).mock.calls[0];
    expect(DateTime.fromJSDate(from, { zone: ZONE }).weekday).toBe(1);
  });

  it("marks every day an event covers, and lists it there with when it begins and ends", async () => {
    await renderMonth([retreat]);
    const labelled = (day: DateTime) => screen.getByLabelText(`${day.toFormat("LLLL d")}, 1 event`, { exact: false });
    for (const offset of [0, 1, 2]) expect(labelled(twelfth.plus({ days: offset }))).toBeTruthy();
    expect(screen.queryByLabelText(new RegExp(`${twelfth.plus({ days: 3 }).toFormat("LLLL d")}, 1 event$`))).toBeNull();

    await fireEvent.press(labelled(twelfth.plus({ days: 1 })));
    const days = [twelfth, twelfth.plus({ days: 2 })].map((day) => day.toFormat("ccc"));
    expect(screen.getByText(new RegExp(`^${days[0]} 7:00\\sPM – ${days[1]} 12:00\\sPM$`))).toBeTruthy();
    await fireEvent.press(screen.getByText("Retreat"));
    expect(push).toHaveBeenLastCalledWith(`/g/g1/calendar/r1?occurrence=${encodeURIComponent(retreat.start_time)}`);
  });
});
