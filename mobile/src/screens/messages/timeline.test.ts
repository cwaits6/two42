import type { ChatMessage } from "@/data/messages/types";

import { buildTimeline, dayLabel, repliesLabel, rootOf, threadOf, type TimelineItem } from "./timeline";

const ZONE = "America/Chicago";
const NOW = new Date("2026-03-05T18:00:00Z");

const message = (id: string, at: string, senderId = "a", replyTo: string | null = null): ChatMessage => ({
  id,
  senderId,
  mine: false,
  text: id,
  mentions: [],
  at,
  edited: false,
  deleted: false,
  removedByChurch: false,
  status: "sent",
  reactions: [],
  replyTo,
  photos: [],
  removedBy: null,
});

const shape = (messages: ChatMessage[], firstUnreadId: string | null = null) =>
  buildTimeline(messages, { zone: ZONE, now: NOW, firstUnreadId }).map((item) =>
    item.kind === "message" ? `${item.key}${item.time ? ` @${item.time}` : ""}${item.startsRun ? " run" : ""}` : item.kind === "day" ? item.label : "NEW",
  );

describe("buildTimeline", () => {
  it("puts a divider at each new day, named Today, Yesterday or the date", () => {
    expect(
      shape([
        message("m1", "2026-03-02T15:00:00Z"),
        message("m2", "2026-03-04T15:00:00Z"),
        message("m3", "2026-03-05T15:00:00Z"),
      ]),
    ).toEqual(["Monday, March 2", "m1 @9:00 AM run", "Yesterday", "m2 @9:00 AM run", "Today", "m3 @9:00 AM run"]);
  });

  it("splits days in the viewer's time zone, not in UTC", () => {
    // 04:30 UTC on the 5th is still the evening of the 4th in Chicago.
    expect(shape([message("m1", "2026-03-05T03:00:00Z"), message("m2", "2026-03-05T04:30:00Z")])).toEqual([
      "Yesterday",
      "m1 @9:00 PM run",
      "m2 @10:30 PM run",
    ]);
  });

  it("shows a time again only 15 minutes or more after the message before", () => {
    expect(
      shape([
        message("m1", "2026-03-05T15:00:00Z"),
        message("m2", "2026-03-05T15:14:59Z"),
        message("m3", "2026-03-05T15:29:59Z"),
      ]),
    ).toEqual(["Today", "m1 @9:00 AM run", "m2", "m3 @9:29 AM run"]);
  });

  it("puts the New messages line before the first unread message", () => {
    expect(shape([message("m1", "2026-03-05T15:00:00Z"), message("m2", "2026-03-05T15:01:00Z")], "m2")).toEqual([
      "Today",
      "m1 @9:00 AM run",
      "NEW",
      "m2 run",
    ]);
  });

  it("starts a new run when the sender changes", () => {
    expect(
      shape([message("m1", "2026-03-05T15:00:00Z", "a"), message("m2", "2026-03-05T15:01:00Z", "a"), message("m3", "2026-03-05T15:02:00Z", "b")]),
    ).toEqual(["Today", "m1 @9:00 AM run", "m2", "m3 run"]);
  });
});

const at = (minute: number) => `2026-03-05T15:${String(minute).padStart(2, "0")}:00Z`;

const links = (messages: ChatMessage[]) =>
  buildTimeline(messages, { zone: ZONE, now: NOW, firstUnreadId: null })
    .filter((item): item is Extract<TimelineItem, { kind: "message" }> => item.kind === "message")
    .map((item) => ({
      id: item.key,
      reply: item.reply ? `${item.reply.to}${item.reply.joined ? " joined" : " copy"}${item.reply.original ? "" : " missing"}` : null,
      line: `${item.lineAbove ? "^" : ""}${item.lineBelow ? "v" : ""}`,
      replies: item.replies ? `${item.replies.count}:${item.replies.senderIds.join(",")}` : null,
    }));

describe("replies", () => {
  it("joins a reply that comes right after its original, and the replies after it, with one line", () => {
    expect(links([message("q", at(0)), message("r1", at(1), "b", "q"), message("r2", at(2), "c", "r1"), message("x", at(3))])).toEqual([
      { id: "q", reply: null, line: "v", replies: "2:b,c" },
      { id: "r1", reply: "q joined", line: "^v", replies: null },
      { id: "r2", reply: "r1 joined", line: "^", replies: null },
      { id: "x", reply: null, line: "", replies: null },
    ]);
  });

  it("puts a copy of the original above a reply when other messages came between", () => {
    expect(links([message("q", at(0)), message("x", at(1)), message("r", at(2), "b", "q")])).toEqual([
      { id: "q", reply: null, line: "", replies: "1:b" },
      { id: "x", reply: null, line: "", replies: null },
      { id: "r", reply: "q copy", line: "", replies: null },
    ]);
  });

  it("counts each replier once, and leaves out deleted replies", () => {
    const deleted = { ...message("r3", at(3), "b", "q"), deleted: true };
    expect(links([message("q", at(0)), message("r1", at(1), "b", "q"), message("r2", at(2), "b", "q"), deleted])[0].replies).toBe("2:b");
  });

  it("leaves out a reply a church admin removed", () => {
    const removed = { ...message("r2", at(2), "c", "q"), removedByChurch: true };
    expect(links([message("q", at(0)), message("r1", at(1), "b", "q"), removed])[0].replies).toBe("1:b");
  });

  it("marks a reply to a message this phone hasn't loaded", () => {
    expect(links([message("r", at(0), "b", "gone")])[0].reply).toBe("gone copy missing");
  });

  it("finds a thread from any message in it", () => {
    const messages = [message("q", at(0)), message("x", at(1)), message("r1", at(2), "b", "q"), message("r2", at(3), "c", "r1")];
    expect(rootOf(messages, "r2")).toBe("q");
    expect(threadOf(messages, "q").map((m) => m.id)).toEqual(["q", "r1", "r2"]);
    expect(repliesLabel(1)).toBe("1 reply");
    expect(repliesLabel(3)).toBe("3 replies");
  });

  it("finds the original however deep the replies go, and stops at a loop", () => {
    const chain = [message("q", at(0)), ...Array.from({ length: 12 }, (_, i) => message(`r${i + 1}`, at(i + 1), "b", i === 0 ? "q" : `r${i}`))];
    expect(rootOf(chain, "r12")).toBe("q");
    expect(threadOf(chain, "q")).toHaveLength(13);
    const loop = [message("a", at(0), "b", "b"), message("b", at(1), "c", "a")];
    expect(["a", "b"]).toContain(rootOf(loop, "a"));
  });
});

describe("dayLabel", () => {
  it("names the year only when it isn't this one", () => {
    expect(dayLabel("2025-12-25T18:00:00Z", ZONE, NOW)).toBe("Thursday, December 25, 2025");
  });
});
