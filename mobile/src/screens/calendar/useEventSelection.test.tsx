import { act, renderHook } from "@testing-library/react-native";

import type { Event, GroupMembership } from "@/data/types";

import { useEventSelection } from "./useEventSelection";

const mockPush = jest.fn();
let mockWidth = 800;
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useIsFocused: () => true }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 844, scale: 3, fontScale: 1 }),
}));

const a = { groupId: "g1", name: "Tuesday group" } as GroupMembership;
const b = { groupId: "g2", name: "Sunday class" } as GroupMembership;
const klass = { id: "c1", group_id: "g2", start_time: "2099-03-06T00:00:00Z" } as Event;

beforeEach(() => {
  mockPush.mockClear();
  mockWidth = 800;
});

describe("the event open beside the calendar", () => {
  it("stays open with its own group after the list moves on without it", async () => {
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b]), {
      initialProps: { events: [klass] },
    });
    await act(async () => result.current.open(klass));
    expect(result.current.shown).toBe(klass);
    expect(result.current.shownGroup).toBe(b);
    expect(mockPush).not.toHaveBeenCalled();

    await rerender({ events: [] });
    expect(result.current.shown).toBe(klass);
    expect(result.current.shownGroup).toBe(b);
  });

  it("shows the list's copy of the open event once the list reads it again", async () => {
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b]), {
      initialProps: { events: [klass] },
    });
    await act(async () => result.current.open(klass));
    const renamed = { ...klass, title: "Sunday class, new room" } as Event;
    await rerender({ events: [renamed] });
    expect(result.current.shown).toBe(renamed);
  });

  it("pushes the event's own screen on a narrow window, in the event's group", async () => {
    mockWidth = 390;
    const { result } = await renderHook(() => useEventSelection("g1", [klass], [a, b]));
    await act(async () => result.current.open(klass));
    expect(mockPush).toHaveBeenCalledWith(`/g/g1/calendar/in/g2/c1?occurrence=${encodeURIComponent(klass.start_time)}`);
    expect(result.current.shown).toBeNull();
  });
});
