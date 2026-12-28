import { ReadError } from "@/data/backend";
import type { ConversationView, OpenConversation } from "@/data/messages/types";
import { pageMemory } from "@/shared/pageMemory";

import { CLOSED_KEPT, keptConversations } from "./keptConversations";

const conversation = (resume: () => Promise<void> = async () => {}) => {
  const held = { get: () => ({}) as ConversationView, close: jest.fn(), resume: jest.fn(resume) };
  return held as typeof held & OpenConversation;
};
const flush = () => new Promise((done) => setImmediate(done));

beforeEach(() => pageMemory.clear());

it("closes a conversation when its last screen leaves, and hands it back listening again", () => {
  const c = conversation();
  const leaveChat = keptConversations.show("a", c, () => {});
  const leaveDetails = keptConversations.show("a", c, () => {});
  leaveDetails();
  expect(c.close).not.toHaveBeenCalled();
  leaveChat();
  expect(c.close).toHaveBeenCalledTimes(1);
  expect(c.resume).not.toHaveBeenCalled();
  expect(keptConversations.wake("a")).toBe(c);
  expect(c.resume).toHaveBeenCalledTimes(1);
  // Its details, opened over it, find it already listening.
  expect(keptConversations.wake("a")).toBe(c);
  expect(c.resume).toHaveBeenCalledTimes(1);
});

it("keeps the few closed last, and any still on a screen", () => {
  const open = conversation();
  keptConversations.show("open", open, () => {});
  for (let i = 0; i < 20; i += 1) keptConversations.show(`c${i}`, conversation(), () => {})();
  expect(keptConversations.size()).toBe(CLOSED_KEPT + 1);
  expect(keptConversations.wake("open")).toBe(open);
  expect(keptConversations.wake("c19")).not.toBeNull();
  expect(keptConversations.wake("c14")).toBeNull();
});

it("holds none after a sign-out, which clears the page memory, nor one still open then", () => {
  keptConversations.show("a", conversation(), () => {})();
  const leave = keptConversations.show("b", conversation(), () => {});
  pageMemory.clear();
  leave();
  expect(keptConversations.size()).toBe(0);
  expect(keptConversations.wake("a")).toBeNull();
});

it("drops one the server no longer lists and tells its screen, but keeps it with no connection", async () => {
  const gone = jest.fn();
  const refused = conversation(async () => {
    throw new ReadError("R1", { code: "no_rows" });
  });
  keptConversations.show("a", refused, () => {})();
  keptConversations.wake("a");
  keptConversations.show("a", refused, gone);
  await flush();
  expect(gone).toHaveBeenCalledTimes(1);
  expect(keptConversations.wake("a")).toBeNull();

  const offline = conversation(async () => {
    throw new ReadError("R2");
  });
  keptConversations.show("b", offline, () => {})();
  keptConversations.wake("b");
  await flush();
  expect(keptConversations.wake("b")).toBe(offline);
});

it("forgets a chat the viewer left", () => {
  const c = conversation();
  const leave = keptConversations.show("a", c, () => {});
  keptConversations.drop("a");
  leave();
  expect(c.close).toHaveBeenCalledTimes(1);
  expect(keptConversations.wake("a")).toBeNull();
});
