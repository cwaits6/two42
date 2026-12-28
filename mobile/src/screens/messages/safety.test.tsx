import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import type { ChatMessage, ChatPerson, ConversationView, OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { pageMemory } from "@/shared/pageMemory";
import { createStore } from "@/shared/store";
import { showActionSheet } from "@/ui/actionSheet";

import { GroupContext } from "@/member/GroupContext";

import { resetBlocks, setBlocked, toggleBlock, useBlockChanges, useBlockedIds } from "./blocks";
import { resetMessagesState } from "./messagesState";
import { useBlockPerson } from "./useBlockPerson";
import { ChatDetails } from "./ChatDetails";
import { blockedLine, Conversation, type ConversationSafety } from "./Conversation";
import { MessageActions } from "./MessageActions";
import { ReportMessage, REPORT_SENT } from "./ReportMessage";

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, disabled }: { children?: string; onPress?: () => void; disabled?: boolean }) => {
      const { Pressable, Text } = jest.requireActual("react-native");
      return children ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`header ${children}`} disabled={disabled} onPress={onPress}>
          <Text>{children}</Text>
        </Pressable>
      ) : null;
    },
    View: () => null,
  });
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
    useFocusEffect: (run: () => void) => {
      const { useEffect } = jest.requireActual("react");
      useEffect(() => run(), [run]);
    },
  };
});
jest.mock("./pickPhotos", () => ({ choosePhotos: jest.fn(), takePhoto: jest.fn(), discardPicked: jest.fn() }));
jest.mock("expo-blur", () => ({ BlurView: () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null }));
jest.mock("@/ui/actionSheet", () => ({ showActionSheet: jest.fn() }));
jest.mock("@/ui/reactions/reactionUsage", () => ({
  reactionUsage: {
    held: () => null,
    heldSkinTone: () => null,
    load: async () => ["❤️", "👍", "😂", "🙏", "😮", "😢"],
    skinTone: async () => 0,
    record: jest.fn(async () => {}),
  },
}));
jest.mock("@/services", () => ({
  backend: {
    conversationMuted: jest.fn(async () => false),
    muteConversation: jest.fn(),
    leaveChat: jest.fn(),
    messagesEnabled: jest.fn(async () => true),
    messageablePeople: jest.fn(async () => []),
    reportMessage: jest.fn(),
    blockedPeople: jest.fn(async () => []),
    blockPerson: jest.fn(async () => ({ ok: true })),
    unblockPerson: jest.fn(async () => ({ ok: true })),
  },
}));

const viewer = { userId: "me", orgId: "o1", firstName: "Henry", lastName: "Mockingham", preferredName: null, suffix: null, timeZone: "America/Chicago" } as Viewer;
const person = (id: string, name: string, deleted = false): ChatPerson => ({ id, name, firstName: name.split(" ")[0], photo: null, deleted });
const ann = person("ann", "Ann Lee");
const bo = person("bo", "Bo Reyes");

const message = (id: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  senderId: "ann",
  mine: false,
  text: `text ${id}`,
  mentions: [],
  at: "2026-03-05T15:00:00Z",
  edited: false,
  deleted: false,
  removedByChurch: false,
  removedBy: null,
  status: "sent",
  reactions: [],
  replyTo: null,
  photos: [],
  ...more,
});

const view = (more: Partial<ConversationView> = {}): ConversationView => ({
  id: "c1",
  kind: "direct",
  title: "Ann Lee",
  name: null,
  people: [ann],
  former: [],
  messages: [],
  hasOlder: false,
  firstUnreadId: null,
  joinedLate: false,
  waitingFor: null,
  notJoinedFor: null,
  seenId: null,
  seenBy: [],
  canRemoveOthers: false,
  closed: false,
  typing: [],
  ...more,
});

function open(initial: ConversationView) {
  const store = createStore(initial);
  return {
    get: store.get,
    subscribe: store.subscribe,
    loadOlder: jest.fn(async () => {}),
    send: jest.fn(),
    retry: jest.fn(),
    edit: jest.fn(async () => ({ ok: true as const })),
    remove: jest.fn(async () => ({ ok: true as const })),
    react: jest.fn(async () => ({ ok: true as const })),
    markRead: jest.fn(),
    typing: jest.fn(),
    photo: jest.fn(async (id: string) => `file:///photos/${id}.jpg`),
    close: jest.fn(),
    resume: jest.fn(async () => {}),
  } satisfies OpenConversation;
}

const safety = (blocked: string[] | null = []): ConversationSafety => ({
  blocked: blocked ? new Set(blocked) : null,
  onReport: jest.fn(),
  onToggleBlock: jest.fn(),
});

/** The onDismiss of the modal around `testID`: iOS calls it once the modal has finished closing. */
function dismissOf(testID: string): () => void {
  let node = screen.getByTestId(testID).parent;
  while (node && !node.props.onDismiss) node = node.parent;
  return node?.props.onDismiss;
}

const pressAlertButton = (alert: jest.SpyInstance, label: string) =>
  act(async () => (alert.mock.calls.at(-1)?.[2] as AlertButton[]).find((b) => b.text === label)?.onPress?.());

beforeEach(() => {
  jest.clearAllMocks();
  resetBlocks();
  resetMessagesState();
});

describe("press and hold on someone else's message", () => {
  const sheet = (more: Partial<Parameters<typeof MessageActions>[0]> = {}) => (
    <MessageActions
      message={message("m1")}
      viewerId="me"
      busy={false}
      onReact={async () => ({ ok: true })}
      onReply={jest.fn()}
      onEdit={jest.fn()}
      onDelete={jest.fn()}
      onClose={jest.fn()}
      {...more}
    />
  );
  const tools = (more = {}) => ({ sender: ann, blocked: false, onReport: jest.fn(), onToggleBlock: jest.fn(), ...more });

  it("offers Report message and Block with the sender's first name", async () => {
    const actions = tools();
    await render(sheet({ safety: actions }));
    await fireEvent.press(screen.getByText("Report message"));
    await fireEvent.press(screen.getByText("Block Ann"));
    expect(actions.onReport).toHaveBeenCalled();
    expect(actions.onToggleBlock).toHaveBeenCalled();
  });

  it("offers Unblock once the sender is blocked, and waits for the blocks to be read", async () => {
    const { rerender } = await render(sheet({ safety: tools({ blocked: true }) }));
    expect(screen.getByText("Unblock Ann")).toBeTruthy();
    await rerender(sheet({ safety: tools({ blocked: null }) }));
    expect(screen.getByTestId("message-block").props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("offers neither on the viewer's own message or one that is gone, and no block for a deleted member", async () => {
    const { rerender } = await render(sheet({ message: message("m1", { mine: true, senderId: "me" }), safety: tools() }));
    expect(screen.queryByTestId("message-report")).toBeNull();
    await rerender(sheet({ message: message("m1", { removedByChurch: true, text: "" }), safety: tools() }));
    expect(screen.queryByTestId("message-report")).toBeNull();
    await rerender(sheet({ safety: tools({ sender: person("x", "Deleted member", true) }) }));
    expect(screen.getByTestId("message-report")).toBeTruthy();
    expect(screen.queryByTestId("message-block")).toBeNull();
  });
});

describe("a conversation", () => {
  it("opens the report once the menu has closed", async () => {
    const tools = safety();
    await render(<Conversation viewer={viewer} conversation={open(view({ messages: [message("m1")] }))} safety={tools} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    const dismissed = dismissOf("message-actions");
    await fireEvent.press(screen.getByTestId("message-report"));
    expect(tools.onReport).not.toHaveBeenCalled();
    await act(async () => dismissed());
    expect(tools.onReport).toHaveBeenCalledWith("m1");
  });

  it("closes the conversation over the chat before opening the report from inside it", async () => {
    const tools = safety();
    const original = message("q", { text: "Who can bring chairs?" });
    const conversation = open(view({ messages: [original, message("x"), message("r1", { replyTo: "q", text: "I can" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} safety={tools} />);
    await fireEvent.press(screen.getByTestId("message-reply-copy"));
    const threadDismissed = dismissOf("reply-thread");
    let threadModal = screen.getByTestId("reply-thread").parent;
    while (threadModal && threadModal.type !== "Modal") threadModal = threadModal.parent;
    await fireEvent(within(threadModal!).getByTestId("message-bubble-r1"), "longPress");
    const menuDismissed = dismissOf("message-actions");
    await fireEvent.press(screen.getByTestId("message-report"));
    await act(async () => menuDismissed());
    expect(screen.queryByTestId("reply-thread")).toBeNull();
    expect(tools.onReport).not.toHaveBeenCalled();
    await act(async () => threadDismissed());
    expect(tools.onReport).toHaveBeenCalledWith("r1");
  });

  it("blocks the sender from the menu once it has closed", async () => {
    const tools = safety();
    await render(<Conversation viewer={viewer} conversation={open(view({ messages: [message("m1")] }))} safety={tools} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    const dismissed = dismissOf("message-actions");
    await fireEvent.press(screen.getByText("Block Ann"));
    await act(async () => dismissed());
    expect(tools.onToggleBlock).toHaveBeenCalledWith(ann, false);
  });

  it("shows the blocked line with Unblock in place of the composer in a direct message with someone blocked", async () => {
    const tools = safety(["ann"]);
    await render(<Conversation viewer={viewer} conversation={open(view({ messages: [message("m1")] }))} safety={tools} />);
    expect(screen.getByText(blockedLine("Ann"))).toBeTruthy();
    expect(screen.queryByTestId("composer-input")).toBeNull();
    await fireEvent.press(screen.getByTestId("conversation-unblock"));
    expect(tools.onToggleBlock).toHaveBeenCalledWith(ann, true);
  });

  it("keeps the composer in a chat with someone blocked", async () => {
    await render(<Conversation viewer={viewer} conversation={open(view({ kind: "chat", people: [ann, bo] }))} safety={safety(["ann"])} />);
    expect(screen.getByTestId("composer-input")).toBeTruthy();
  });
});

describe("Report message", () => {
  const reportView = view({
    messages: [
      message("a", { mine: true, senderId: "me", text: "Are you coming?" }),
      message("b", { text: "Earlier from Ann" }),
      message("m1", { text: "The reported one", photos: [{ id: "p1", w: 1, h: 1 }, { id: "p2", w: 1, h: 1 }] }),
    ],
  });

  it("says what goes, sends the chosen earlier messages and the note once, and opens each photo for its copy", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.mocked(backend.reportMessage).mockResolvedValue({ ok: true, photosNotSent: 0 });
    const conversation = open(reportView);
    const onClose = jest.fn();
    await render(<ReportMessage viewer={viewer} conversation={conversation} messageId="m1" onClose={onClose} />);
    expect(screen.getByText(/Your church admins get a copy of this message/)).toBeTruthy();
    expect(screen.getByText("2 photos")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-earlier-b"));
    await fireEvent.changeText(screen.getByTestId("report-note"), " Not kind ");
    await fireEvent.press(screen.getByLabelText("header Send"));
    await fireEvent.press(screen.getByLabelText("header Send"));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(backend.reportMessage).toHaveBeenCalledTimes(1);
    const [, report, photos] = jest.mocked(backend.reportMessage).mock.calls[0];
    expect(report).toEqual({
      messageId: "m1",
      text: "The reported one",
      note: "Not kind",
      earlier: [{ messageId: "b", text: "Earlier from Ann", hasPhoto: false }],
      photoCount: 2,
    });
    await expect(Promise.all(photos.map((p) => p()))).resolves.toEqual(["file:///photos/p1.jpg", "file:///photos/p2.jpg"]);
    expect(alert.mock.calls[0][0]).toBe(REPORT_SENT);
    expect(onClose).not.toHaveBeenCalled();
    await pressAlertButton(alert, "OK");
    expect(onClose).toHaveBeenCalled();
  });

  it("says when a photo couldn't go with the report", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.mocked(backend.reportMessage).mockResolvedValue({ ok: true, photosNotSent: 1 });
    await render(<ReportMessage viewer={viewer} conversation={open(reportView)} messageId="m1" onClose={jest.fn()} />);
    await fireEvent.press(screen.getByTestId("report-send"));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(alert.mock.calls[0][1]).toMatch(/1 photo couldn’t be sent with it/);
  });

  it("stays open with the reason when the report isn't sent", async () => {
    jest.mocked(backend.reportMessage).mockResolvedValue({ ok: false, message: "Couldn’t report that message." });
    const onClose = jest.fn();
    await render(<ReportMessage viewer={viewer} conversation={open(reportView)} messageId="m1" onClose={onClose} />);
    await fireEvent.press(screen.getByTestId("report-send"));
    expect(await screen.findByText("Couldn’t report that message.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lets no more than five earlier messages be chosen", async () => {
    const many = view({ messages: [...Array.from({ length: 7 }, (_, i) => message(`e${i}`)), message("m1")] });
    await render(<ReportMessage viewer={viewer} conversation={open(many)} messageId="m1" onClose={jest.fn()} />);
    for (let i = 0; i < 5; i += 1) await fireEvent.press(screen.getByTestId(`report-earlier-e${i}`));
    expect(screen.getByTestId("report-earlier-e5").props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByTestId("report-earlier-e0").props.accessibilityState).toMatchObject({ disabled: false });
  });

  it("can't report the viewer's own message or one that is gone", async () => {
    await render(<ReportMessage viewer={viewer} conversation={open(reportView)} messageId="a" onClose={jest.fn()} />);
    expect(screen.getByText(/can’t be reported/)).toBeTruthy();
    expect(screen.getByLabelText("header Send").props.accessibilityState).toMatchObject({ disabled: true });
  });
});

describe("Details", () => {
  const detailsSafety = (blocked: string[] | null = []) => ({
    blocked: blocked ? new Set(blocked) : null,
    onToggleBlock: jest.fn(),
    onContactChurch: jest.fn(),
  });

  it("offers Block and Contact church admins in a direct message", async () => {
    const tools = detailsSafety();
    await render(<ChatDetails viewer={viewer} conversation={open(view())} onLeft={jest.fn()} safety={tools} />);
    await fireEvent.press(screen.getByText("Block Ann"));
    expect(tools.onToggleBlock).toHaveBeenCalledWith(ann, false);
    await fireEvent.press(screen.getByText("Contact church admins"));
    expect(tools.onContactChurch).toHaveBeenCalled();
  });

  it("offers Unblock for someone blocked", async () => {
    const tools = detailsSafety(["ann"]);
    await render(<ChatDetails viewer={viewer} conversation={open(view())} onLeft={jest.fn()} safety={tools} />);
    await fireEvent.press(screen.getByText("Unblock Ann"));
    expect(tools.onToggleBlock).toHaveBeenCalledWith(ann, true);
  });

  it("opens an action sheet from a person's row in a chat", async () => {
    const tools = detailsSafety(["bo"]);
    await render(<ChatDetails viewer={viewer} conversation={open(view({ kind: "chat", people: [ann, bo] }))} onLeft={jest.fn()} safety={tools} />);
    expect(screen.queryByTestId("details-block")).toBeNull();
    expect(screen.getByText("Blocked")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("details-person-ann"));
    const [options, choose] = jest.mocked(showActionSheet).mock.calls[0];
    expect(options.options).toEqual(["Block Ann", "Cancel"]);
    expect(options.destructiveButtonIndex).toBe(0);
    choose(0);
    expect(tools.onToggleBlock).toHaveBeenCalledWith(ann, false);
    await fireEvent.press(screen.getByTestId("details-person-bo"));
    expect(jest.mocked(showActionSheet).mock.calls[1][0].options).toEqual(["Unblock Bo", "Cancel"]);
  });
});

describe("blocking", () => {
  it("confirms Block in a system alert, then every screen sees the person blocked", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const { result } = await renderHook(() => useBlockedIds(viewer));
    await waitFor(() => expect(result.current).toEqual(new Set()));
    toggleBlock(viewer, { id: "ann", firstName: "Ann" }, false);
    expect(alert.mock.calls[0][0]).toBe("Block Ann?");
    expect(alert.mock.calls[0][1]).toMatch(/^Their prayer requests and comments are hidden from you.* Neither of you can start a direct message.* They aren’t told\.$/);
    expect(backend.blockPerson).not.toHaveBeenCalled();
    await pressAlertButton(alert, "Block");
    expect(backend.blockPerson).toHaveBeenCalledWith(viewer, "ann");
    expect(result.current).toEqual(new Set(["ann"]));
    await act(async () => toggleBlock(viewer, { id: "ann", firstName: "Ann" }, true));
    await waitFor(() => expect(result.current).toEqual(new Set()));
    expect(backend.unblockPerson).toHaveBeenCalledWith(viewer, "ann");
  });

  it("tells the prayer and announcement screens to read again after a block lands, and not after one that fails", async () => {
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const changed = jest.fn();
    await renderHook(() => useBlockChanges(changed));
    await act(async () => void (await setBlocked(viewer, { id: "ann", firstName: "Ann" }, true)));
    expect(changed).toHaveBeenCalledTimes(1);
    jest.mocked(backend.unblockPerson).mockResolvedValueOnce({ ok: false, message: "Couldn't unblock that person. Try again." });
    await act(async () => void (await setBlocked(viewer, { id: "ann", firstName: "Ann" }, false)));
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("says so when a block isn't saved, and changes nothing", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.mocked(backend.blockPerson).mockResolvedValueOnce({ ok: false, message: "Couldn't block that person. Try again." });
    const { result } = await renderHook(() => useBlockedIds(viewer));
    await waitFor(() => expect(result.current).toEqual(new Set()));
    toggleBlock(viewer, { id: "ann", firstName: "Ann" }, false);
    await pressAlertButton(alert, "Block");
    expect(alert.mock.calls.at(-1)?.[0]).toBe("Not blocked");
    expect(result.current).toEqual(new Set());
  });

  it("keeps the newest read when the viewer changes and comes back before an older read answers", async () => {
    const other = { ...viewer, userId: "someone" } as Viewer;
    const answers: ((ids: string[]) => void)[] = [];
    jest.mocked(backend.blockedPeople).mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { result, rerender } = await renderHook(({ who }: { who: Viewer }) => useBlockedIds(who), { initialProps: { who: viewer } });
    await rerender({ who: other });
    await rerender({ who: viewer });
    expect(answers).toHaveLength(3);
    await act(async () => answers[2](["ann"]));
    await act(async () => answers[0]([]));
    expect(result.current).toEqual(new Set(["ann"]));
  });
});

describe("a person's Directory page", () => {
  const group = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <GroupContext.Provider value={{ viewer, group }}>{children}</GroupContext.Provider>
  );
  const named = (id: string, first: string) => ({ id, first_name: first, last_name: "Lee", preferred_name: null });

  it("offers Block for anyone else with an account, says who is blocked, and nothing on the viewer's own page", async () => {
    jest.mocked(backend.messageablePeople).mockResolvedValue([ann]);
    jest.mocked(backend.blockedPeople).mockResolvedValue(["bo"]);
    const { result } = await renderHook(() => useBlockPerson(), { wrapper });
    await waitFor(() => expect(result.current(named("ann", "Ann"))).toMatchObject({ firstName: "Ann", blocked: false }));
    expect(result.current(named("bo", "Bo"))).toMatchObject({ firstName: "Bo", blocked: true });
    // Not someone the viewer could message, and still offered.
    expect(result.current(named("cy", "Cy"))).toMatchObject({ firstName: "Cy", blocked: false });
    expect(result.current({ ...named("dee", "Dee"), has_login: false })).toBeUndefined();
    expect(result.current(named("me", "Henry"))).toBeUndefined();
  });

  it("empties the page memory once a block lands, and not when it is refused", async () => {
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    pageMemory.set("prayerBoard", "their posts", pageMemory.generation());
    jest.mocked(backend.blockPerson).mockResolvedValueOnce({ ok: false, message: "Couldn't block that person. Try again." });
    await act(async () => void (await setBlocked(viewer, { id: "ann", firstName: "Ann" }, true)));
    expect(pageMemory.size()).toBe(1);
    await act(async () => void (await setBlocked(viewer, { id: "ann", firstName: "Ann" }, true)));
    expect(pageMemory.size()).toBe(0);
  });

  it("offers Block while Messages is off, and its confirm leaves out what Messages does", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.mocked(backend.messagesEnabled).mockResolvedValueOnce(false);
    const { result } = await renderHook(() => useBlockPerson(), { wrapper });
    await waitFor(() => expect(result.current(named("ann", "Ann"))).toBeDefined());
    result.current(named("ann", "Ann"))!.block();
    expect(alert.mock.calls[0][0]).toBe("Block Ann?");
    expect(alert.mock.calls[0][1]).toBe(
      "Their prayer requests and comments are hidden from you on the web and in the iPhone app. Anonymous requests, comments with the name hidden, and posts in groups where you lead or moderate still show. They aren’t told.",
    );
    expect((alert.mock.calls[0][2] as AlertButton[]).map((b) => [b.text, b.style])).toEqual([
      ["Cancel", "cancel"],
      ["Block", "destructive"],
    ]);
  });

  it("unblocks from the page straight away", async () => {
    jest.mocked(backend.blockedPeople).mockResolvedValue(["bo"]);
    const { result } = await renderHook(() => useBlockPerson(), { wrapper });
    await waitFor(() => expect(result.current(named("bo", "Bo"))?.blocked).toBe(true));
    await act(async () => result.current(named("bo", "Bo"))!.unblock());
    expect(backend.unblockPerson).toHaveBeenCalledWith(viewer, "bo");
    await waitFor(() => expect(result.current(named("bo", "Bo"))?.blocked).toBe(false));
  });
});
