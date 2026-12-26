import { describe, expect, it } from "vitest";
import {
  TEAM_REQUEST_COPY,
  answerFailure,
  approvedLine,
  askFailure,
  canAsk,
  cancelFailure,
  isNotWaiting,
  requestCardLine,
  requestSettingHelp,
  requestToDoTitle,
} from "./teamRequests";

const outsider = { can_answer: false, on_team: false, request_asked_at: null };

describe("canAsk", () => {
  it("offers Ask to join to a group member who is not on a team that takes requests", () => {
    expect(canAsk(true, outsider)).toBe(true);
  });

  it.each([
    ["the team takes no requests", false, outsider],
    ["they are on the team", true, { ...outsider, on_team: true }],
    ["they can answer, so can add themselves", true, { ...outsider, can_answer: true }],
    ["their request already waits", true, { ...outsider, request_asked_at: "2026-11-01T12:00:00Z" }],
    ["nothing is known of them", true, null],
  ])("does not when %s", (_, takesRequests, access) => {
    expect(canAsk(takesRequests, access)).toBe(false);
  });
});

describe("requestCardLine", () => {
  it("invites a person who can ask, and says so once they asked", () => {
    expect(requestCardLine(true, outsider)).toBe("You can ask to join");
    expect(requestCardLine(true, { ...outsider, request_asked_at: "2026-11-01T12:00:00Z" })).toBe("Request sent");
  });

  it("keeps Request sent after the setting is turned off", () => {
    expect(requestCardLine(false, { ...outsider, request_asked_at: "2026-11-01T12:00:00Z" })).toBe("Request sent");
  });

  it("says nothing for a team that takes no requests, or to someone on it or who answers for it", () => {
    expect(requestCardLine(false, outsider)).toBeNull();
    expect(requestCardLine(true, { ...outsider, on_team: true })).toBeNull();
    expect(requestCardLine(true, { ...outsider, can_answer: true })).toBeNull();
  });
});

describe("what a refusal says", () => {
  it("names the setting turned off meanwhile and a person already on the team", () => {
    expect(askFailure({ code: "TJ002" })).toBe("This team isn't taking requests right now.");
    expect(askFailure({ code: "TJ003" })).toBe("You're already on this team.");
    expect(askFailure({ code: "TJ001" })).toBe("Couldn't send your request. Try again.");
    expect(askFailure(null)).toBe("Couldn't send your request. Try again.");
  });

  it("tells a person cancelling that an answer came first", () => {
    expect(cancelFailure({ code: "TJ005" })).toBe("Your request was already answered.");
    expect(cancelFailure({ code: "57014" })).toBe("Couldn't cancel your request. Try again.");
  });

  it("tells the second person to answer that the request no longer waits", () => {
    expect(isNotWaiting({ code: "TJ004" })).toBe(true);
    expect(answerFailure({ code: "TJ004" })).toBe("That request isn't waiting anymore.");
    expect(isNotWaiting({ code: "42501" })).toBe(false);
    expect(answerFailure({ code: "42501" })).toBe("Couldn't update the request. Try again.");
  });
});

describe("copy", () => {
  it("names the approved person", () => {
    expect(approvedLine("Henry Mockingham")).toBe("Henry Mockingham is on the team.");
  });

  it("counts the people who asked", () => {
    expect(requestToDoTitle(1, "Greeters")).toBe("1 person asked to join Greeters");
    expect(requestToDoTitle(4, "Greeters")).toBe("4 people asked to join Greeters");
  });

  it("says who can approve under the setting, the strictest rule first", () => {
    const start = "Members of the group who aren't on this team can ask to join it.";
    expect(requestSettingHelp({ isPrayerTeam: false, givesPermissions: false })).toBe(
      `${start} Requests wait on the team's page until someone approves or declines them.`,
    );
    expect(requestSettingHelp({ isPrayerTeam: true, givesPermissions: false })).toBe(
      `${start} Only a leader or the team's lead can approve.`,
    );
    expect(requestSettingHelp({ isPrayerTeam: true, givesPermissions: true })).toBe(
      `${start} Only a leader can approve.`,
    );
  });

  it("holds the approved strings", () => {
    expect(TEAM_REQUEST_COPY).toMatchObject({
      setting: "People can ask to join",
      ask: "Ask to join",
      sent: "Request sent",
      cancel: "Cancel request",
      invite: "You can ask to join this team.",
      waiting: "Your request is waiting for an answer.",
      cancelled: "Request cancelled.",
      heading: "Asked to join",
      declined: "Request declined.",
      notLoaded: "Couldn't load the requests. Try again.",
      toDoDetail: "Approve or decline",
    });
  });
});
