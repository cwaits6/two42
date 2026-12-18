import { SOMEONE, type ConversationRow } from "@/data/messages/types";

import { rowLabel, rowSubtitle, rowTime, unreadBadge, unreadLabel } from "./listRows";

const ZONE = "America/Chicago";
const NOW = new Date("2026-03-05T18:00:00Z");

const row = (more: Partial<ConversationRow> = {}): ConversationRow => ({
  id: "c1",
  kind: "direct",
  title: "Ann Lee",
  people: [],
  preview: "You: See you there",
  at: "2026-03-05T15:00:00Z",
  unread: 0,
  notJoinedFor: null,
  ...more,
});

describe("rowSubtitle", () => {
  it("shows the newest message", () => {
    expect(rowSubtitle(row())).toBe("You: See you there");
  });

  it("says whose phone the conversation waits on while this phone isn't in it", () => {
    expect(rowSubtitle(row({ notJoinedFor: "Ann", preview: null }))).toBe("Messages will appear when Ann is next in the app");
  });

  it("names nobody for a group's or team's chat, where any member's phone lets this one in", () => {
    expect(rowSubtitle(row({ kind: "group", notJoinedFor: SOMEONE, preview: null }))).toBe(
      "Messages will appear when someone in this chat is next in the app",
    );
  });

  it("has nothing to say for a conversation with no messages", () => {
    expect(rowSubtitle(row({ preview: null }))).toBeNull();
  });
});

describe("rowTime", () => {
  it("shows the time today, Yesterday, the weekday this week, then the date", () => {
    expect(rowTime("2026-03-05T15:00:00Z", ZONE, NOW)).toBe("9:00 AM");
    expect(rowTime("2026-03-04T15:00:00Z", ZONE, NOW)).toBe("Yesterday");
    expect(rowTime("2026-03-01T15:00:00Z", ZONE, NOW)).toBe("Sunday");
    expect(rowTime("2026-02-10T15:00:00Z", ZONE, NOW)).toBe("Feb 10");
    expect(rowTime("2025-02-10T15:00:00Z", ZONE, NOW)).toBe("Feb 10, 2025");
  });
});

describe("unread", () => {
  it("shows nothing at zero and stops counting at 99", () => {
    expect(unreadBadge(0)).toBeNull();
    expect(unreadBadge(3)).toBe("3");
    expect(unreadBadge(120)).toBe("99+");
  });

  it("is worded for VoiceOver", () => {
    expect(unreadLabel(1)).toBe("1 unread message");
    expect(unreadLabel(4)).toBe("4 unread messages");
    expect(rowLabel(row({ unread: 2 }), ZONE, NOW)).toBe("Ann Lee, You: See you there, 9:00 AM, 2 unread messages");
  });
});
