import { act, renderHook, waitFor } from "@testing-library/react-native";

import type { ChatMessage, ConversationView, OpenConversation } from "@/data/messages/types";
import { REPORT_EARLIER_OFFERED } from "@/data/messages/reportRequest";

import { usePagedTo } from "./usePagedTo";

const message = (id: string): ChatMessage => ({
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
});

/** A conversation of `total` messages, oldest first, showing the newest `page` and paging in `page` more each time. */
function conversation(total: number, page: number) {
  const all = Array.from({ length: total }, (_, n) => message(`m${n}`));
  let shown = page;
  const view = () => ({ messages: all.slice(-shown), hasOlder: shown < total }) as unknown as ConversationView;
  const loadOlder = jest.fn(async () => {
    shown = Math.min(total, shown + page);
  });
  return { open: { get: view, loadOlder } as unknown as OpenConversation, loadOlder };
}

it("pages in earlier messages to offer when the reported one is first in the window", async () => {
  const { open, loadOlder } = conversation(30, 5);
  const { result } = await renderHook(() => usePagedTo(open, "m25"));
  await waitFor(() => expect(result.current).toBe(true));
  expect(loadOlder).toHaveBeenCalled();
  const before = open.get().messages.findIndex((m) => m.id === "m25");
  expect(before).toBeGreaterThanOrEqual(REPORT_EARLIER_OFFERED);
});

it("stops when no older messages are left", async () => {
  const { open } = conversation(4, 2);
  const { result } = await renderHook(() => usePagedTo(open, "m2"));
  await waitFor(() => expect(result.current).toBe(true));
  await act(async () => {});
  expect(open.get().hasOlder).toBe(false);
});

it("pages nothing when enough earlier messages are already shown", async () => {
  const { open, loadOlder } = conversation(30, 20);
  const { result } = await renderHook(() => usePagedTo(open, "m29"));
  await waitFor(() => expect(result.current).toBe(true));
  expect(loadOlder).not.toHaveBeenCalled();
});
