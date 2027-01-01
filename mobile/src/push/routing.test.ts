import { openTap, pushTarget } from "./routing";

const GROUP = "c0000000-0000-0000-0000-00000000000b";
const EVENT = "e0000000-0000-0000-0000-000000000001";
const ANNOUNCEMENT = "a0000000-0000-0000-0000-000000000001";
const CONVERSATION = "d0000000-0000-0000-0000-000000000001";
const TEAM = "b0000000-0000-0000-0000-000000000001";
const OTHER_GROUP = "c0000000-0000-0000-0000-00000000000c";

describe("pushTarget", () => {
  it("opens the event for an event reminder", () => {
    expect(pushTarget({ kind: "event_reminder", groupId: GROUP, eventId: EVENT })).toBe(
      `/g/${GROUP}/calendar/${EVENT}`,
    );
  });

  it("opens the date of a repeating event the reminder names, and the event alone for a made-up one", () => {
    const at = (occurrence: unknown) => pushTarget({ kind: "event_reminder", groupId: GROUP, eventId: EVENT, occurrence });
    expect(at("2026-12-06T18:00:00.000Z")).toBe(`/g/${GROUP}/calendar/${EVENT}?occurrence=2026-12-06T18%3A00%3A00.000Z`);
    expect(at("../more")).toBe(`/g/${GROUP}/calendar/${EVENT}`);
    expect(at(7)).toBe(`/g/${GROUP}/calendar/${EVENT}`);
  });

  it("carries the host's message a notification is about, and leaves out a made-up one", () => {
    const about = (messageId: unknown, occurrence?: string) =>
      pushTarget({ kind: "event_reminder", groupId: GROUP, eventId: EVENT, occurrence, messageId });
    expect(about(CONVERSATION)).toBe(`/g/${GROUP}/calendar/${EVENT}?message=${CONVERSATION}`);
    expect(about(CONVERSATION, "2026-12-06T18:00:00.000Z")).toBe(
      `/g/${GROUP}/calendar/${EVENT}?occurrence=2026-12-06T18%3A00%3A00.000Z&message=${CONVERSATION}`,
    );
    expect(about("x&reply=yes")).toBe(`/g/${GROUP}/calendar/${EVENT}`);
  });

  it("opens the event on its new day for a notice that it changed, sent as the kind installed apps open", () => {
    const data = { kind: "event_reminder", groupId: GROUP, eventId: EVENT, occurrence: "2026-12-07T00:00:00+00:00" };
    expect(pushTarget(data)).toBe(`/g/${GROUP}/calendar/${EVENT}?occurrence=${encodeURIComponent("2026-12-07T00:00:00+00:00")}`);
  });

  it("opens the announcement for an announcement", () => {
    expect(pushTarget({ kind: "announcement", groupId: GROUP, announcementId: ANNOUNCEMENT })).toBe(
      `/g/${GROUP}/announcements/${ANNOUNCEMENT}`,
    );
  });

  it("opens the team's Serving page for a serving notice", () => {
    expect(pushTarget({ kind: "serving", groupId: GROUP, teamId: TEAM })).toBe(`/g/${GROUP}/group/serving/${TEAM}`);
  });

  it("opens the team's page for a request to join it, set to leave for the Serving list when the page is closed to the person", () => {
    const target = `/g/${GROUP}/group/serving/${TEAM}?fallback=serving`;
    expect(pushTarget({ kind: "team_request", groupId: GROUP, teamId: TEAM })).toBe(target);
    expect(pushTarget({ kind: "team_request", groupId: GROUP, teamId: TEAM }, OTHER_GROUP)).toBe(target);
  });

  it("opens My profile for a family request, whichever group is open", () => {
    expect(pushTarget({ kind: "family_request" })).toBe("/profile/my-profile");
    expect(pushTarget({ kind: "family_request" }, OTHER_GROUP)).toBe("/profile/my-profile");
  });

  it("opens the group's Supper club page for a Supper club notice", () => {
    expect(pushTarget({ kind: "supper_club", groupId: GROUP })).toBe(`/g/${GROUP}/group/supper-club`);
  });

  it("opens a serving or Supper club notice in its own group when another group is open", () => {
    expect(pushTarget({ kind: "serving", groupId: GROUP, teamId: TEAM }, OTHER_GROUP)).toBe(`/g/${GROUP}/group/serving/${TEAM}`);
    expect(pushTarget({ kind: "supper_club", groupId: GROUP }, OTHER_GROUP)).toBe(`/g/${GROUP}/group/supper-club`);
  });

  it("opens screens that sit outside the profile menu and the Group tab", () => {
    const targets = [
      pushTarget({ kind: "event_reminder", groupId: GROUP, eventId: EVENT }),
      pushTarget({ kind: "announcement", groupId: GROUP, announcementId: ANNOUNCEMENT }),
    ];
    for (const target of targets) expect(target).not.toMatch(/\/(more|group|profile)(\/|$)/);
  });

  it.each([
    ["no group", { kind: "event_reminder", eventId: EVENT }],
    ["no event", { kind: "event_reminder", groupId: GROUP }],
    ["an announcement id on a reminder", { kind: "event_reminder", groupId: GROUP, announcementId: ANNOUNCEMENT }],
    ["no announcement", { kind: "announcement", groupId: GROUP }],
    ["an id that is a path", { kind: "announcement", groupId: GROUP, announcementId: "../../more" }],
    ["a number for an id", { kind: "event_reminder", groupId: GROUP, eventId: 7 }],
    ["no team", { kind: "serving", groupId: GROUP }],
    ["a team id that is a path", { kind: "serving", groupId: GROUP, teamId: "../../more" }],
    ["no group on a Supper club notice", { kind: "supper_club" }],
    ["no team on a request to join", { kind: "team_request", groupId: GROUP }],
    ["no group on a request to join", { kind: "team_request", teamId: TEAM }],
    ["a team id that is a path on a request to join", { kind: "team_request", groupId: GROUP, teamId: "../../more" }],
  ])("opens nothing with %s", (_, data) => {
    expect(pushTarget(data)).toBeNull();
  });

  it("opens a message's conversation under the group the member has open", () => {
    expect(pushTarget({ kind: "message", conversationId: CONVERSATION, seq: 4, ciphertext: "aGk=" }, GROUP)).toBe(
      `/g/${GROUP}/messages/${CONVERSATION}`,
    );
  });

  it.each([
    ["no group open", { kind: "message", conversationId: CONVERSATION, seq: 4 }, null],
    ["no conversation", { kind: "message", seq: 4 }, GROUP],
    ["a conversation id that is a path", { kind: "message", conversationId: "../more", seq: 4 }, GROUP],
  ])("opens no message with %s", (_, data, group) => {
    expect(pushTarget(data, group)).toBeNull();
  });

  it.each([
    ["an unknown kind", { kind: "serving_reminder", groupId: GROUP, eventId: EVENT }],
    ["no kind", { groupId: GROUP, eventId: EVENT }],
    ["no data", undefined],
    ["text for data", "event_reminder"],
  ])("opens nothing for %s", (_, data) => {
    expect(pushTarget(data)).toBeNull();
  });
});

describe("openTap", () => {
  const tap = (data: unknown) => ({ notification: { request: { content: { data } } } });

  it("clears the tap before opening its screen", () => {
    const calls: string[] = [];
    openTap(
      tap({ kind: "announcement", groupId: GROUP, announcementId: ANNOUNCEMENT }),
      () => calls.push("clear"),
      (target) => calls.push(target),
    );
    expect(calls).toEqual(["clear", `/g/${GROUP}/announcements/${ANNOUNCEMENT}`]);
  });

  it("opens the team's page for a request to join that launched the app, under whichever group was open", () => {
    const calls: string[] = [];
    openTap(
      tap({ kind: "team_request", groupId: GROUP, teamId: TEAM }),
      () => calls.push("clear"),
      (target) => calls.push(target),
      OTHER_GROUP,
    );
    expect(calls).toEqual(["clear", `/g/${GROUP}/group/serving/${TEAM}?fallback=serving`]);
  });

  it("clears a tap it can't open, so it isn't tried again", () => {
    const clear = jest.fn();
    const navigate = jest.fn();
    openTap(tap({ kind: "unknown", groupId: GROUP }), clear, navigate);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does nothing without a tap", () => {
    const clear = jest.fn();
    openTap(null, clear, jest.fn());
    expect(clear).not.toHaveBeenCalled();
  });
});
