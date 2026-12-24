import { describe, expect, it } from "vitest";
import {
  cleanMessage,
  countLines,
  forLine,
  messageDate,
  pushBody,
  receivedLine,
  resultLines,
  sendLabel,
  sentLine,
  type ReceivedMessage,
  type SentMessage,
} from "./hostMessages";

const ZONE = "America/New_York";
const NOW = new Date("2027-01-20T12:00:00Z");
const SENDER = { first_name: "Leah", last_name: "Park", preferred_name: null, suffix: null };
const SENT: SentMessage = { id: "m1", body: "Hi", choice: "no_reply", people: 8, sent_at: "2027-01-11T20:05:00Z", ...SENDER };
const RECEIVED: ReceivedMessage = { id: "m1", body: "Hi", sent_at: SENT.sent_at, ...SENDER, is_own: true, about_names: [] };

describe("the count", () => {
  it.each([
    [{ people: 1, unreachable: 0 }, ["1 person will get this."], "Send to 1 person"],
    [{ people: 8, unreachable: 1 }, ["8 people will get this.", "1 more can't be reached by email or phone."], "Send to 8 people"],
    [{ people: 8, unreachable: 3 }, ["8 people will get this.", "3 more can't be reached by email or phone."], "Send to 8 people"],
    [{ people: 0, unreachable: 2 }, ["No one here can be reached by email or phone."], "Send"],
    [{ people: 0, unreachable: 0 }, ["No one is in this list."], "Send"],
  ])("%o", (count, lines, label) => {
    expect(countLines(count)).toEqual(lines);
    expect(sendLabel(count)).toBe(label);
  });

  it("names no number before there is one", () => {
    expect(sendLabel(null)).toBe("Send");
  });
});

describe("resultLines", () => {
  it.each([
    [{ sent: 1, waiting: 0, missed: 0 }, ["Sent to 1 person."]],
    [{ sent: 9, waiting: 1, missed: 0 }, ["Sent to 9 people.", "1 person gets it by email when the daily email limit resets."]],
    [
      { sent: 9, waiting: 4, missed: 2 },
      ["Sent to 9 people.", "4 people get it by email when the daily email limit resets.", "2 people didn't get it."],
    ],
    // Nobody known to be reached, and a push that may have arrived.
    [{ sent: 0, waiting: 0, missed: 1 }, ["1 person didn't get it."]],
  ])("%o", (result, lines) => {
    expect(resultLines(result)).toEqual(lines);
  });
});

describe("rows", () => {
  it("say the choice, the number, who sent it and when", () => {
    expect(sentLine(SENT, ZONE, NOW)).toBe("To No reply yet · 8 people · Leah Park · Jan 11, 3:05 PM");
    expect(sentLine({ ...SENT, choice: "no", people: 1 }, ZONE, NOW)).toBe("To Can't go · 1 person · Leah Park · Jan 11, 3:05 PM");
    expect(sentLine({ ...SENT, people: 0 }, ZONE, NOW)).toContain("0 people");
  });

  it("leave out a sender with no name, and name the year of an older message", () => {
    const gone = { first_name: null, last_name: null };
    expect(sentLine({ ...SENT, ...gone }, ZONE, NOW)).toBe("To No reply yet · 8 people · Jan 11, 3:05 PM");
    expect(receivedLine({ ...RECEIVED, ...gone, sent_at: "2026-12-31T20:05:00Z" }, ZONE, NOW)).toBe("Dec 31, 2026, 3:05 PM");
  });

  it("tell a reader only who sent it and when", () => {
    expect(receivedLine(RECEIVED, ZONE, NOW)).toBe("Leah Park · Jan 11, 3:05 PM");
  });
});

describe("forLine", () => {
  it.each([
    [false, ["Sam"], "This is for Sam."],
    [false, ["Sam", "Ann"], "This is for Sam and Ann."],
    [false, ["Sam", "Ann", "Joe"], "This is for Sam, Ann and Joe."],
    [false, [null], "This is for someone in your household."],
    [false, ["Sam", null], "This is for someone in your household."],
    [true, ["Sam"], "This is for you and Sam."],
    [true, ["Sam", "Ann"], "This is for you, Sam and Ann."],
    [true, [" "], "This is for you and someone in your household."],
    [true, [], null],
    [false, [], null],
  ])("%s %o", (isOwn, names, line) => {
    expect(forLine(isOwn, names)).toBe(line);
  });
});

describe("pushBody", () => {
  it("names the host and who it is for", () => {
    expect(pushBody("Leah Park", true, [], "Bring a chair")).toBe("Leah Park: Bring a chair");
    expect(pushBody("Leah Park", false, ["Sam"], "Bring a chair")).toBe("Leah Park, for Sam: Bring a chair");
    expect(pushBody(null, true, ["Sam"], "Bring a chair")).toBe("A host, for you and Sam: Bring a chair");
  });

  it("is one line, and the start of a long message cut at a word", () => {
    expect(pushBody("Leah", true, [], "One\n\ntwo")).toBe("Leah: One two");
    const body = pushBody("Leah", true, [], "chairs ".repeat(140));
    expect(body.length).toBeLessThan(260);
    expect(body).toMatch(/ chairs…$/);
    // Never half of a character.
    expect(pushBody("Leah", true, [], "🎉".repeat(500))).toBe(`Leah: ${"🎉".repeat(240)}…`);
  });
});

it("keeps a message's own line breaks as one kind", () => {
  expect(cleanMessage("  One\r\ntwo\rthree\n\n ")).toBe("One\ntwo\nthree");
});

it("names the date's day in the church's zone", () => {
  expect(messageDate("2027-01-11T02:00:00Z", ZONE)).toBe("Sunday, January 10");
});
