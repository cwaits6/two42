import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";

import { ReadError } from "@/data/backend";
import type { ConversationView, OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { createStore } from "@/shared/store";

import { ChatDetails } from "./ChatDetails";

jest.mock("expo-router", () => ({
  useFocusEffect: (run: () => void) => {
    const { useEffect } = jest.requireActual("react");
    useEffect(() => run(), [run]);
  },
}));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null }));
jest.mock("@/services", () => ({
  backend: { leaveChat: jest.fn(), conversationMuted: jest.fn(), muteConversation: jest.fn() },
}));

const conversationMuted = jest.mocked(backend.conversationMuted);
const muteConversation = jest.mocked(backend.muteConversation);

const viewer: Viewer = {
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

const view: ConversationView = {
  id: "c1",
  kind: "direct",
  title: "Ann Lee",
  name: null,
  people: [{ id: "ann", name: "Ann Lee", firstName: "Ann", photo: null, deleted: false }],
  former: [],
  seenBy: [],
  canRemoveOthers: false,
  closed: false,
  messages: [],
  hasOlder: false,
  firstUnreadId: null,
  joinedLate: false,
  waitingFor: null,
  notJoinedFor: null,
  seenId: null,
  typing: [],
};

function conversation(): OpenConversation {
  const store = createStore(view);
  return {
    get: store.get,
    subscribe: store.subscribe,
    loadOlder: jest.fn(async () => {}),
    photo: jest.fn(async () => null),
    send: jest.fn(),
    retry: jest.fn(),
    edit: jest.fn(async () => ({ ok: true as const })),
    remove: jest.fn(async () => ({ ok: true as const })),
    react: jest.fn(async () => ({ ok: true as const })),
    markRead: jest.fn(),
    typing: jest.fn(),
    close: jest.fn(),
    resume: jest.fn(async () => {}),
  };
}

beforeEach(() => jest.clearAllMocks());

describe("Mute in a conversation's details", () => {
  it("mutes a conversation that isn't muted, then offers Unmute", async () => {
    conversationMuted.mockResolvedValue(false);
    muteConversation.mockResolvedValue({ ok: true });
    await render(<ChatDetails viewer={viewer} conversation={conversation()} onLeft={jest.fn()} />);
    expect(await screen.findByText("Mute")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId("details-mute")));
    expect(muteConversation).toHaveBeenCalledWith(viewer, "c1", true);
    expect(screen.getByText("Unmute")).toBeTruthy();
    expect(screen.getByText("You get no notifications from this conversation.")).toBeTruthy();
  });

  it("unmutes a muted conversation", async () => {
    conversationMuted.mockResolvedValue(true);
    muteConversation.mockResolvedValue({ ok: true });
    await render(<ChatDetails viewer={viewer} conversation={conversation()} onLeft={jest.fn()} />);
    expect(await screen.findByText("Unmute")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId("details-mute")));
    expect(muteConversation).toHaveBeenCalledWith(viewer, "c1", false);
    expect(screen.getByText("Mute")).toBeTruthy();
  });

  it("keeps the row as it was and says so when the save fails", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    conversationMuted.mockResolvedValue(false);
    muteConversation.mockResolvedValue({ ok: false, message: "Couldn’t mute this conversation. Try again." });
    await render(<ChatDetails viewer={viewer} conversation={conversation()} onLeft={jest.fn()} />);
    await screen.findByText("Mute");
    await act(async () => fireEvent.press(screen.getByTestId("details-mute")));
    expect(alert).toHaveBeenCalledWith("Not saved", "Couldn’t mute this conversation. Try again.");
    expect(screen.getByText("Mute")).toBeTruthy();
    alert.mockRestore();
  });

  it("waits to offer either while the mute can't be read", async () => {
    conversationMuted.mockRejectedValue(new ReadError("R1"));
    await render(<ChatDetails viewer={viewer} conversation={conversation()} onLeft={jest.fn()} />);
    await act(async () => fireEvent.press(await screen.findByTestId("details-mute")));
    expect(muteConversation).not.toHaveBeenCalled();
  });
});
