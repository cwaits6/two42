import { act, renderHook } from "@testing-library/react-native";

import type { Event, GroupMembership } from "@/data/types";

import { publishEventChange } from "./eventChanges";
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
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b], events), {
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
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b], events), {
      initialProps: { events: [klass] },
    });
    await act(async () => result.current.open(klass));
    const renamed = { ...klass, title: "Sunday class, new room" } as Event;
    await rerender({ events: [renamed] });
    expect(result.current.shown).toBe(renamed);
  });

  it("pushes the event's own screen on a narrow window, in the event's group", async () => {
    mockWidth = 390;
    const { result } = await renderHook(() => useEventSelection("g1", [klass], [a, b], [klass]));
    await act(async () => result.current.open(klass));
    expect(mockPush).toHaveBeenCalledWith(`/g/g1/calendar/in/g2/c1?occurrence=${encodeURIComponent(klass.start_time)}`);
    expect(result.current.shown).toBeNull();
  });

  it("opens with Going picked for a quick Going only, afresh for each one", async () => {
    const { result } = await renderHook(() => useEventSelection("g1", [klass], [a, b], [klass]));
    await act(async () => result.current.open(klass, { answer: "yes" }));
    const first = result.current.goingPicked;
    expect(first).toBeGreaterThan(0);
    await act(async () => result.current.open(klass, { answer: "yes" }));
    expect(result.current.goingPicked).toBeGreaterThan(first);
    await act(async () => result.current.open(klass));
    expect(result.current.goingPicked).toBe(0);
  });

  it("carries a quick Going to the pushed screen, and not to the next event opened", async () => {
    mockWidth = 390;
    const { result } = await renderHook(() => useEventSelection("g1", [klass], [a, b], [klass]));
    const href = `/g/g1/calendar/in/g2/c1?occurrence=${encodeURIComponent(klass.start_time)}`;
    await act(async () => result.current.open(klass, { answer: "yes" }));
    expect(mockPush).toHaveBeenLastCalledWith(`${href}&answer=yes`);
    await act(async () => result.current.open(klass));
    expect(mockPush).toHaveBeenLastCalledWith(href);
  });

  it("closes a date deleted on this phone once the list reads without it", async () => {
    const later = { ...klass, start_time: "2099-03-13T00:00:00Z" } as Event;
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b], events), {
      initialProps: { events: [klass, later] },
    });
    await act(async () => result.current.open(klass));
    await act(async () => publishEventChange("deleted"));
    expect(result.current.shown).toBe(klass);
    await rerender({ events: [later] });
    expect(result.current.shown).toBeNull();
  });

  it("keeps a cancelled or removed date open once the list drops it", async () => {
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b], events), {
      initialProps: { events: [klass] },
    });
    await act(async () => result.current.open(klass));
    await act(async () => publishEventChange("marked"));
    await rerender({ events: [] });
    expect(result.current.shown).toBe(klass);
  });

  it("follows a date moved on this phone to the event's nearest date", async () => {
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b], events), {
      initialProps: { events: [klass] },
    });
    await act(async () => result.current.open(klass));
    await act(async () => publishEventChange("saved"));
    const moved = { ...klass, start_time: "2099-03-07T00:00:00Z" } as Event;
    const far = { ...klass, start_time: "2099-03-14T00:00:00Z" } as Event;
    await rerender({ events: [far, moved] });
    expect(result.current.shown).toBe(moved);
  });

  it("follows a date saved on its own to its new time, not to the event's nearest other date", async () => {
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b], events), {
      initialProps: { events: [klass] },
    });
    await act(async () => result.current.open(klass));
    await act(async () => publishEventChange("saved"));
    const next = { ...klass, start_time: "2099-03-07T00:00:00Z" } as Event;
    const alone = { ...klass, id: "x1", series_id: "c1", series_occurrence_date: "2099-03-06T00:00:00+00:00", start_time: "2099-03-09T00:00:00Z" } as Event;
    await rerender({ events: [next, alone] });
    expect(result.current.shown).toBe(alone);
  });

  it("keeps a date open from another period after a change elsewhere", async () => {
    const { result, rerender } = await renderHook(({ events }: { events: Event[] }) => useEventSelection("g1", events, [a, b], events), {
      initialProps: { events: [klass] },
    });
    await act(async () => result.current.open(klass));
    await rerender({ events: [] });
    await act(async () => publishEventChange("deleted"));
    await rerender({ events: [] as Event[] });
    expect(result.current.shown).toBe(klass);
  });
});
