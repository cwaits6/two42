import { act, render, renderHook, screen, waitFor } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";

import GroupTabs from "@/app/(member)/g/[groupId]/_layout";
import type { ChatPerson } from "@/data/messages/types";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { messagesAnswer } from "./messagesAnswer";
import { resetMessagesState } from "./messagesState";
import { useMessagePerson } from "./useMessagePerson";

const mockNavigate = jest.fn();
let mockSegments: string[] = ["(member)", "g", "[groupId]", "(home)"];

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ groupId: "g1" }),
  useRouter: () => ({ navigate: mockNavigate, replace: jest.fn(), push: jest.fn() }),
  useSegments: () => mockSegments,
  // The screen is in front for as long as it is mounted.
  useFocusEffect: (run: () => void | (() => void)) => jest.requireActual("react").useEffect(run, [run]),
}));
// Each time the Messages tab is drawn, whether it was hidden, so a single frame without it counts.
let mockHiddenFrames: boolean[] = [];
jest.mock("expo-router/native-tabs", () => {
  const { Text, View } = jest.requireActual("react-native");
  const Trigger = Object.assign(
    ({ name, hidden, testID }: { name: string; hidden?: boolean; testID?: string }) => {
      if (name === "messages") mockHiddenFrames.push(hidden === true);
      return hidden ? null : <Text testID={testID}>{name}</Text>;
    },
    { Icon: () => null, Label: () => null },
  );
  const NativeTabs = Object.assign(
    ({ children, hidden }: { children: unknown; hidden?: boolean }) => <View testID={hidden ? "tab-bar-hidden" : "tab-bar"}>{children}</View>,
    { Trigger },
  );
  return { NativeTabs };
});
const mockItems = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItem: jest.fn((key: string) => mockItems.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockItems.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockItems.delete(key)),
}));
jest.mock("@/ui/Icon", () => ({ tabIcon: () => ({}) }));

const mockViewer: Viewer = {
  userId: "me",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Henry",
  preferredName: null,
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
};
const mockGroup: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };

jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ viewer: mockViewer, groups: [mockGroup], refreshing: false }) }));
jest.mock("@/services", () => ({
  activeGroup: { select: jest.fn(async () => {}) },
  backend: { messagesEnabled: jest.fn(), watchMessages: jest.fn(), messageablePeople: jest.fn(), startDirect: jest.fn() },
}));

const enabled = jest.mocked(backend.messagesEnabled);
const watch = jest.mocked(backend.watchMessages);
const messageable = jest.mocked(backend.messageablePeople);
const startDirect = jest.mocked(backend.startDirect);

let changes: ((state: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, "addEventListener").mockImplementation((_, run) => {
  changes.push(run as (state: AppStateStatus) => void);
  return { remove: () => (changes = changes.filter((c) => c !== run)) } as unknown as ReturnType<typeof AppState.addEventListener>;
});

const ALL = ["tab-home", "tab-calendar", "tab-messages", "tab-directory", "tab-group"];
const WITHOUT = ALL.filter((tab) => tab !== "tab-messages");
const unanswered = () => new Promise<boolean>(() => {});
const toFront = () => act(async () => changes.forEach((run) => run("active")));

const tabs = () => screen.getAllByTestId(/^tab-(?!bar)/).map((tab) => tab.props.testID as string);

beforeEach(() => {
  jest.clearAllMocks();
  resetMessagesState();
  mockItems.clear();
  mockHiddenFrames = [];
  mockSegments = ["(member)", "g", "[groupId]", "(home)"];
  watch.mockReturnValue(() => {});
});

describe("the tab bar", () => {
  it("reads Home, Calendar, Messages, Directory, Group for a church with Messages on, and listens for messages", async () => {
    enabled.mockResolvedValue(true);
    await render(<GroupTabs />);
    await waitFor(() => expect(watch).toHaveBeenCalledWith(mockViewer, expect.any(Function)));
    expect(tabs()).toEqual(ALL);
  });

  it("has all five tabs from the first render, before the church's setting is known, and the answer on moves none", async () => {
    let answer: (on: boolean) => void = () => {};
    enabled.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await render(<GroupTabs />);
    expect(tabs()).toEqual(ALL);
    // Nothing listens on a guess.
    expect(watch).not.toHaveBeenCalled();
    await act(async () => answer(true));
    expect(tabs()).toEqual(ALL);
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it("has four tabs from the first render of a later start once Messages was off, for that person only", async () => {
    enabled.mockResolvedValue(false);
    const first = await render(<GroupTabs />);
    await waitFor(() => expect(tabs()).toEqual(WITHOUT));
    await first.unmount();

    resetMessagesState();
    enabled.mockReturnValue(unanswered());
    const second = await render(<GroupTabs />);
    expect(tabs()).toEqual(WITHOUT);
    expect(watch).not.toHaveBeenCalled();
    await second.unmount();

    resetMessagesState();
    mockItems.forEach((_, key) => mockItems.set(key, "someone-else"));
    await render(<GroupTabs />);
    expect(tabs()).toEqual(ALL);
  });

  it("takes Messages away when the church turns it off and the app comes back to the front, and keeps that", async () => {
    enabled.mockResolvedValue(true);
    await render(<GroupTabs />);
    await waitFor(() => expect(watch).toHaveBeenCalled());
    expect(mockItems.size).toBe(0);
    enabled.mockResolvedValue(false);
    await toFront();
    await waitFor(() => expect(tabs()).toEqual(WITHOUT));
    expect([...mockItems.values()]).toEqual(["me"]);
  });

  it.each([
    ["shown when nothing is known", null, ALL],
    ["shown when Messages was on", true, ALL],
    ["away when Messages was off", false, WITHOUT],
  ])("keeps the tab %s and the setting can't be read", async (_, before, expected) => {
    if (before !== null) {
      enabled.mockResolvedValueOnce(before);
      const earlier = await render(<GroupTabs />);
      await waitFor(() => expect(tabs()).toEqual(expected));
      enabled.mockRejectedValue(new Error("offline"));
      await toFront();
      expect(tabs()).toEqual(expected);
      await earlier.unmount();
      resetMessagesState();
    }
    enabled.mockRejectedValue(new Error("offline"));
    const kept = [...mockItems.values()];
    await render(<GroupTabs />);
    await act(async () => {});
    expect(tabs()).toEqual(expected);
    expect([...mockItems.values()]).toEqual(kept);
  });

  it("has four tabs and listens for nothing while Messages is off", async () => {
    enabled.mockResolvedValue(false);
    await render(<GroupTabs />);
    await waitFor(() => expect(tabs()).toEqual(WITHOUT));
    expect(watch).not.toHaveBeenCalled();
  });

  it("stops listening when the tabs go", async () => {
    const stop = jest.fn();
    watch.mockReturnValue(stop);
    enabled.mockResolvedValue(true);
    const rendered = await render(<GroupTabs />);
    await waitFor(() => expect(watch).toHaveBeenCalled());
    await rendered.unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("shows Messages when the church turns it on and the app comes back to the front, without a restart", async () => {
    enabled.mockResolvedValue(false);
    await render(<GroupTabs />);
    await waitFor(() => expect(tabs()).toEqual(WITHOUT));
    expect([...mockItems.values()]).toEqual(["me"]);
    enabled.mockResolvedValue(true);
    await act(async () => changes.forEach((run) => run("background")));
    expect(enabled).toHaveBeenCalledTimes(1);
    await act(async () => changes.forEach((run) => run("active")));
    await waitFor(() => expect(tabs()).toContain("tab-messages"));
    expect(enabled).toHaveBeenCalledTimes(2);
    expect(mockItems.size).toBe(0);
  });

  it("keeps the tab away while the app, back at the front, asks again after learning Messages is off", async () => {
    enabled.mockResolvedValueOnce(false).mockReturnValue(unanswered());
    await render(<GroupTabs />);
    await waitFor(() => expect(tabs()).toEqual(WITHOUT));
    await toFront();
    expect(enabled).toHaveBeenCalledTimes(2);
    expect(tabs()).toEqual(WITHOUT);
  });

  it("keeps the tab and goes on listening while the app asks again, when an earlier start had Messages off", async () => {
    mockItems.set("two42.messagesOff", "me");
    const stop = jest.fn();
    watch.mockReturnValue(stop);
    enabled.mockResolvedValueOnce(true).mockReturnValue(unanswered());
    await render(<GroupTabs />);
    await waitFor(() => expect(tabs()).toEqual(ALL));
    await toFront();
    expect(enabled).toHaveBeenCalledTimes(2);
    expect(tabs()).toEqual(ALL);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });

  it("keeps the newest read's answer when an older read answers after it", async () => {
    let answerFirst: (on: boolean) => void = () => {};
    enabled.mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve))).mockResolvedValueOnce(true);
    await render(<GroupTabs />);
    await act(async () => changes.forEach((run) => run("active")));
    await waitFor(() => expect(watch).toHaveBeenCalled());
    await act(async () => answerFirst(false));
    expect(tabs()).toContain("tab-messages");
  });

  it("keeps the newest read's off when an older read fails after it", async () => {
    let failFirst: (error: Error) => void = () => {};
    enabled.mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject))).mockResolvedValueOnce(false);
    await render(<GroupTabs />);
    await toFront();
    await waitFor(() => expect(tabs()).toEqual(WITHOUT));
    await act(async () => failFirst(new Error("offline")));
    expect(tabs()).toEqual(WITHOUT);
  });

  it.each([false, true])("takes nothing from another person's answer of %s in the same launch", async (on) => {
    messagesAnswer.set({ viewerId: "someone-else", on, phase: "answered" });
    enabled.mockReturnValue(unanswered());
    await render(<GroupTabs />);
    expect(tabs()).toEqual(ALL);
    expect(mockHiddenFrames).not.toContain(true);
    expect(watch).not.toHaveBeenCalled();
  });

  it("is hidden while a conversation is open", async () => {
    enabled.mockResolvedValue(true);
    mockSegments = ["(member)", "g", "[groupId]", "messages", "[conversationId]"];
    await render(<GroupTabs />);
    expect(screen.getByTestId("tab-bar-hidden")).toBeTruthy();
  });
});

describe("Message on a Directory entry", () => {
  const ann: ChatPerson = { id: "ann", name: "Ann Lee", firstName: "Ann", photo: null, deleted: false };
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <GroupContext.Provider value={{ viewer: mockViewer, group: mockGroup }}>{children}</GroupContext.Provider>
  );

  it("is offered for someone who can be messaged, and opens the direct message with them", async () => {
    enabled.mockResolvedValue(true);
    messageable.mockResolvedValue([ann]);
    startDirect.mockResolvedValue({ ok: true, conversationId: "c1" });
    const { result } = await renderHook(() => useMessagePerson(), { wrapper });
    await waitFor(() => expect(result.current("ann")).toBeDefined());
    result.current("ann")!();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/g/g1/messages/c1"));
    expect(startDirect).toHaveBeenCalledWith(mockViewer, "ann");
  });

  it("opens nothing when the answer comes after the person left the screen", async () => {
    enabled.mockResolvedValue(true);
    messageable.mockResolvedValue([ann]);
    let answer: (value: { ok: true; conversationId: string }) => void = () => {};
    startDirect.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    mockNavigate.mockClear();
    const { result, unmount } = await renderHook(() => useMessagePerson(), { wrapper });
    await waitFor(() => expect(result.current("ann")).toBeDefined());
    result.current("ann")!();
    await waitFor(() => expect(startDirect).toHaveBeenCalled());
    unmount();
    answer({ ok: true, conversationId: "c1" });
    await new Promise((done) => setTimeout(done, 0));
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("is absent for the viewer's own entry and for a person without an account", async () => {
    enabled.mockResolvedValue(true);
    messageable.mockResolvedValue([ann, { ...ann, id: "me" }]);
    const { result } = await renderHook(() => useMessagePerson(), { wrapper });
    await waitFor(() => expect(result.current("ann")).toBeDefined());
    expect(result.current("me")).toBeUndefined();
    expect(result.current("no-account")).toBeUndefined();
  });

  it("is absent while Messages is off, and the people are never read", async () => {
    enabled.mockResolvedValue(false);
    const { result } = await renderHook(() => useMessagePerson(), { wrapper });
    await waitFor(() => expect(enabled).toHaveBeenCalled());
    expect(result.current("ann")).toBeUndefined();
    expect(messageable).not.toHaveBeenCalled();
  });
});
