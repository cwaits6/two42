import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useIsFocused, useRouter } from "expo-router";
import { DateTime } from "luxon";

import type { Event, GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { PeriodView } from "./PeriodView";

jest.mock("expo-router", () => ({ useRouter: jest.fn(), useIsFocused: jest.fn(() => true) }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/services", () => ({ backend: { eventsBetween: jest.fn() } }));
jest.mock("@/screens/EventDetail", () => ({ EventDetail: () => null }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

const ZONE = "America/New_York";
const viewer = { userId: "u1", orgId: "o1", timeZone: ZONE } as Viewer;
const group = { groupId: "g1", name: "Tuesday group", isLeader: false, color: "#B85C38" } as GroupMembership;
const push = jest.fn();
jest.mocked(useRouter).mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
jest.mocked(useIsFocused).mockReturnValue(true);

// The 10th of this month at 7:00 PM, a date the month view always shows.
const tenth = DateTime.now().setZone(ZONE).startOf("month").plus({ days: 9 }).set({ hour: 19 });
const study = { id: "s1", title: "Weekly study", start_time: tenth.toUTC().toISO()!, end_time: null, location: null } as Event;

async function renderMonth() {
  jest.mocked(backend.eventsBetween).mockResolvedValue([study]);
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <PeriodView unit="month" viewSwitch={null} />
    </GroupContext.Provider>,
  );
  await act(async () => {});
}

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
});
