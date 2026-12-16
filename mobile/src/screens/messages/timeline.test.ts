import type { ChatMessage } from "@/data/messages/types";

import { buildTimeline, dayLabel } from "./timeline";

const ZONE = "America/Chicago";
const NOW = new Date("2026-03-05T18:00:00Z");

const message = (id: string, at: string, senderId = "a"): ChatMessage => ({
  id,
  senderId,
  mine: false,
  text: id,
  mentions: [],
  at,
  edited: false,
  deleted: false,
  status: "sent",
  reactions: [],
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

describe("dayLabel", () => {
  it("names the year only when it isn't this one", () => {
    expect(dayLabel("2025-12-25T18:00:00Z", ZONE, NOW)).toBe("Thursday, December 25, 2025");
  });
});
