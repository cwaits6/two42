import { describe, expect, it } from "vitest";
import { deletedNotice, emailOutcome, movedNotice, publishedNotice, rotationDeletedNotice } from "./emailOutcome";

describe("emailOutcome", () => {
  it("is unsent when a send failed or the send threw", () => {
    expect(emailOutcome({ sent: 3, failed: 0 }).unsent).toBe(false);
    expect(emailOutcome({ sent: 2, failed: 1 }).unsent).toBe(true);
    expect(emailOutcome(null)).toEqual({ sent: 0, unsent: true });
  });
});

describe("movedNotice", () => {
  it("says nothing changed when the supper already starts then", () => {
    expect(movedNotice("Supper moved.", { ...emailOutcome({ sent: 0, failed: 0 }), unchanged: true })).toEqual({
      kind: "success",
      text: "It already starts then. Nothing changed and nobody was told.",
    });
  });

  it("only succeeds when everyone at the table was emailed", () => {
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 4, failed: 0 }))).toEqual({
      kind: "success",
      text: "Supper moved.",
    });
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 3, failed: 1 })).kind).toBe("warning");
    expect(movedNotice("Date moved.", emailOutcome(null)).text).toBe("Date moved. Nobody was told. Let the table know the new date.");
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 3, failed: 1 })).text).toContain("Some people weren't told.");
  });
});

describe("publishedNotice", () => {
  it("counts the people emailed, not the people whose tables changed", () => {
    expect(publishedNotice({ changed: 5, ...emailOutcome({ sent: 4, failed: 0 }) }).text).toBe(
      "Tables published. 4 people were told."
    );
  });

  it("warns when emails did not go out", () => {
    expect(publishedNotice({ changed: 5, ...emailOutcome(null) }).kind).toBe("warning");
  });

  it("says so when no one's table changed", () => {
    expect(publishedNotice({ changed: 0, ...emailOutcome({ sent: 0, failed: 0 }) }).text).toBe(
      "Tables published. No one's table changed."
    );
  });
});

describe("deletedNotice", () => {
  it("only succeeds when everyone at the date's suppers was emailed", () => {
    expect(deletedNotice(emailOutcome({ sent: 3, failed: 0 }))).toEqual({ kind: "success", text: "Date deleted." });
    expect(deletedNotice(emailOutcome({ sent: 2, failed: 1 }))).toEqual({
      kind: "warning",
      text: "Date deleted. Some people weren't told. Let the tables know their supper is off.",
    });
    expect(deletedNotice(emailOutcome(null)).text).toBe("Date deleted. Nobody was told. Let the tables know their supper is off.");
  });
});

describe("emails kept until the daily email limit resets", () => {
  it("are counted in the notice and are not a failure", () => {
    const outcome = emailOutcome({ sent: 4, failed: 0, queued: 2 });
    expect(outcome).toEqual({ sent: 4, queued: 2, unsent: false });
    expect(publishedNotice({ changed: 6, ...outcome }).text).toBe(
      "Tables published. 4 people were told. 2 emails go out when the daily email limit resets.",
    );
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 0, failed: 0, queued: 1 })).text).toBe(
      "Supper moved. 1 email goes out when the daily email limit resets.",
    );
    expect(deletedNotice(outcome).text).toBe("Date deleted. 2 emails go out when the daily email limit resets.");
  });

  it("are counted in a warning too, after its follow-up", () => {
    const outcome = emailOutcome({ sent: 1, failed: 1, queued: 2 });
    expect(movedNotice("Supper moved.", outcome)).toEqual({
      kind: "warning",
      text: "Supper moved. Some people weren't told. Let the table know the new date. 2 emails go out when the daily email limit resets.",
    });
    expect(publishedNotice({ changed: 4, ...outcome }).text).toBe(
      "Tables published. Some people weren't told. Let the people at the tables know. 2 emails go out when the daily email limit resets.",
    );
    expect(deletedNotice(outcome).text).toBe(
      "Date deleted. Some people weren't told. Let the tables know their supper is off. 2 emails go out when the daily email limit resets.",
    );
  });
});

describe("rotationDeletedNotice", () => {
  it("only succeeds when everyone was told, or there was nobody to tell", () => {
    expect(rotationDeletedNotice(emailOutcome({ sent: 3, failed: 0 }))).toEqual({ kind: "success", text: "Rotation deleted." });
    expect(rotationDeletedNotice(emailOutcome({ sent: 0, failed: 0 }))).toEqual({ kind: "success", text: "Rotation deleted." });
  });

  it("says who still has to hear", () => {
    expect(rotationDeletedNotice(emailOutcome({ sent: 2, failed: 1 }))).toEqual({
      kind: "warning",
      text: "Rotation deleted. Some people weren't told. Let them know it's off.",
    });
    expect(rotationDeletedNotice(emailOutcome(null))).toEqual({
      kind: "warning",
      text: "Rotation deleted. Nobody was told. Let the people signed up know it's off.",
    });
  });

  it("adds the emails kept until the daily email limit resets to any of them", () => {
    expect(rotationDeletedNotice(emailOutcome({ sent: 1, failed: 0, queued: 2 })).text).toBe(
      "Rotation deleted. 2 emails go out when the daily email limit resets.",
    );
    expect(rotationDeletedNotice(emailOutcome({ sent: 1, failed: 1, queued: 1 })).text).toBe(
      "Rotation deleted. Some people weren't told. Let them know it's off. 1 email goes out when the daily email limit resets.",
    );
    expect(rotationDeletedNotice(emailOutcome({ sent: 0, failed: 1, queued: 2 })).text).toBe(
      "Rotation deleted. Nobody was told. Let the people signed up know it's off. 2 emails go out when the daily email limit resets.",
    );
  });
});
