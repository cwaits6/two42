import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

import SubscribeCalendar from "@/app/(member)/subscribe-calendar";
import type { GroupMembership, Viewer } from "@/data/types";
import { logWarn } from "@/log";
import { backend } from "@/services";

const mockBack = jest.fn();
let mockParams: { eventId?: string; eventTitle?: string } = {};
let mockGroups: GroupMembership[] = [];
let mockViewer = { userId: "u1" } as Viewer;

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/config", () => ({ API_URL: "https://two42.example" }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups }), useViewer: () => mockViewer }));
jest.mock("@/services", () => ({
  backend: { calendarLinkToken: jest.fn(), calendarLinkTokenCurrent: jest.fn(async () => true) },
}));

const TOKEN = "3f0c2a52-8a4e-4f0b-9c55-0d6a1a2b3c4d";
const a = { groupId: "g1", name: "Tuesday group", isLeader: false, permissions: [], color: "#B85C38" } as GroupMembership;
const b = { groupId: "g2", name: "Sunday class", isLeader: false, permissions: [], color: "#2F6E45" } as GroupMembership;
const token = jest.mocked(backend.calendarLinkToken);
let open: jest.SpyInstance;
let userNumber = 0;

async function renderSheet(groups: GroupMembership[], params: typeof mockParams = {}) {
  mockGroups = groups;
  mockParams = params;
  await render(<SubscribeCalendar />);
}

const press = async (testID: string) => {
  await fireEvent.press(screen.getByTestId(testID));
  await act(async () => {});
};

beforeEach(() => {
  jest.clearAllMocks();
  // The sheet holds one token per member while the app is open, so each test is another member.
  mockViewer = { userId: `u${++userNumber}` } as Viewer;
  token.mockResolvedValue({ ok: true, token: TOKEN });
  open = jest.spyOn(Linking, "openURL").mockResolvedValue();
});

describe("the Subscribe sheet", () => {
  it("warns that a new link stops the earlier one, before any choice", async () => {
    await renderSheet([a, b]);
    expect(screen.getByText("A new link replaces your earlier one, and the earlier link stops working.")).toBeTruthy();
    expect(token).not.toHaveBeenCalled();
  });

  it("offers All my groups and each group to a member of two groups", async () => {
    await renderSheet([a, b]);
    expect(screen.getByText("All my groups")).toBeTruthy();
    expect(screen.getByText("Tuesday group")).toBeTruthy();
    expect(screen.getByText("Sunday class")).toBeTruthy();
    expect(screen.queryByText("This event")).toBeNull();
  });

  it("leaves All my groups out for a member of one group", async () => {
    await renderSheet([a]);
    expect(screen.queryByText("All my groups")).toBeNull();
    expect(screen.getByText("Tuesday group")).toBeTruthy();
  });

  it("opens the feed for every group as a webcal link and closes", async () => {
    await renderSheet([a, b]);
    await press("subscribe-all");
    expect(open).toHaveBeenCalledWith(`webcal://two42.example/api/calendar/feed.ics?token=${TOKEN}`);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("opens one group's feed", async () => {
    await renderSheet([a, b]);
    await press("subscribe-g2");
    expect(open).toHaveBeenCalledWith(`webcal://two42.example/api/calendar/feed.ics?token=${TOKEN}&group=g2`);
  });

  it("offers the event it was opened from, and opens that event's feed", async () => {
    await renderSheet([a], { eventId: "e1", eventTitle: "Weekly study" });
    expect(screen.getByLabelText("This event, Weekly study")).toBeTruthy();
    await press("subscribe-event");
    expect(open).toHaveBeenCalledWith(`webcal://two42.example/api/events/e1/ics?token=${TOKEN}`);
  });

  it("asks for one token however many choices are made", async () => {
    await renderSheet([a, b]);
    await press("subscribe-g1");
    await press("subscribe-g2");
    expect(open).toHaveBeenCalledTimes(2);
    expect(token).toHaveBeenCalledTimes(1);
  });

  it("opens nothing and goes nowhere once it was closed while the link was prepared", async () => {
    let made: (result: { ok: true; token: string }) => void = () => {};
    token.mockReturnValueOnce(new Promise((resolve) => (made = resolve)));
    mockGroups = [a];
    mockParams = {};
    const view = await render(<SubscribeCalendar />);
    await press("subscribe-g1");
    await view.unmount();
    await act(async () => made({ ok: true, token: TOKEN }));
    expect(open).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("shows why a link couldn't be made, and tries the same choice again", async () => {
    token.mockResolvedValueOnce({ ok: false, message: "Couldn't create your calendar link. Wait a minute, then try again." });
    await renderSheet([a, b]);
    await press("subscribe-g2");
    expect(screen.getByText("Couldn't create your calendar link. Wait a minute, then try again.")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("Try again"));
    await act(async () => {});
    expect(open).toHaveBeenCalledWith(`webcal://two42.example/api/calendar/feed.ics?token=${TOKEN}&group=g2`);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("stays open and says so when the phone can't open the link, without logging it", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    open.mockRejectedValue(new Error(`Unable to open URL: webcal://two42.example/api/calendar/feed.ics?token=${TOKEN}`));
    await renderSheet([a]);
    await press("subscribe-g1");
    expect(alert).toHaveBeenCalledWith("Couldn’t open your calendar", "Try again.");
    expect(mockBack).not.toHaveBeenCalled();
    // The error's message holds the link, so the lines are the ones the logger itself would write.
    const { formatLine } = jest.requireActual<typeof import("@/log")>("@/log");
    const calls = jest.mocked(logWarn).mock.calls;
    expect(calls).toHaveLength(1);
    const lines = calls.map(([what, error, where]) => formatLine("warn", what, error, where, "TESTREF1")).join();
    expect(lines).toContain("Calendar subscription link could not be opened");
    expect(lines).not.toContain(TOKEN);
  });
});
