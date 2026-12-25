import { describe, expect, it } from "vitest";
import { ASK_UNCONFIRMED, emailReachCopy, emailSentCopy } from "./EmailTeamButton";

describe("emailReachCopy", () => {
  it("names the number the server counted, and that the dates go to a phone or by email", () => {
    expect(emailReachCopy(3)).toEqual({
      intro: "Everyone on the team (3 members) will get the open dates below, on their phone or by email.",
      send: "Send to 3 members",
      nobody: false,
    });
    expect(emailReachCopy(1)).toEqual({
      intro: "Everyone on the team (1 member) will get the open dates below, on their phone or by email.",
      send: "Send to 1 member",
      nobody: false,
    });
  });

  it("names no number when the count could not be read", () => {
    expect(emailReachCopy(null)).toEqual({
      intro: "Everyone on the team will get the open dates below, on their phone or by email.",
      send: "Send",
      nobody: false,
    });
  });

  it("says nobody can be reached for a counted zero, never for a count that failed", () => {
    expect(emailReachCopy(0).nobody).toBe(true);
    expect(emailReachCopy(null).nobody).toBe(false);
  });
});

describe("emailSentCopy", () => {
  it("counts the people told, without saying how", () => {
    expect(emailSentCopy(3)).toBe("Sent to 3 team members.");
    expect(emailSentCopy(1)).toBe("Sent to 1 team member.");
  });

  it("adds the emails that wait and the people who were not told", () => {
    expect(emailSentCopy(2, 1, 3)).toBe(
      "Sent to 2 team members. 1 more go out when the daily email limit resets. 3 didn't get it. Let them know the open dates.",
    );
  });

  it("gives no number when nobody was told for sure and a push may have gone", () => {
    expect(emailSentCopy(0, 0, 2, true)).toBe(ASK_UNCONFIRMED);
    expect(ASK_UNCONFIRMED).toBe("We couldn't confirm that anyone got it. Let them know the open dates.");
  });
});
