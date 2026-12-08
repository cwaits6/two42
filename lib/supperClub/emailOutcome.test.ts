import { describe, expect, it } from "vitest";
import { deletedNotice, emailOutcome, movedNotice, publishedNotice } from "./emailOutcome";

describe("emailOutcome", () => {
  it("is unsent when a send failed, the cap refused the batch, or the send threw", () => {
    expect(emailOutcome({ sent: 3, failed: 0, capped: false }).unsent).toBe(false);
    expect(emailOutcome({ sent: 2, failed: 1, capped: false }).unsent).toBe(true);
    expect(emailOutcome({ sent: 0, failed: 0, capped: true }).unsent).toBe(true);
    expect(emailOutcome(null)).toEqual({ sent: 0, capped: false, unsent: true });
  });
});

describe("movedNotice", () => {
  it("says nothing changed when the supper already starts then", () => {
    expect(movedNotice("Supper moved.", { ...emailOutcome({ sent: 0, failed: 0, capped: false }), unchanged: true })).toEqual({
      kind: "success",
      text: "It already starts then. Nothing changed and no emails went out.",
    });
  });

  it("only succeeds when everyone at the table was emailed", () => {
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 4, failed: 0, capped: false }))).toEqual({
      kind: "success",
      text: "Supper moved.",
    });
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 3, failed: 1, capped: false })).kind).toBe("warning");
    expect(movedNotice("Date moved.", emailOutcome(null)).text).toBe("Date moved. No emails went out. Let the table know the new date.");
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 3, failed: 1, capped: false })).text).toContain("Some emails didn't go out.");
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 0, failed: 0, capped: true })).text).toContain("email limit");
  });
});

describe("publishedNotice", () => {
  it("counts the people emailed, not the people whose tables changed", () => {
    expect(publishedNotice({ changed: 5, ...emailOutcome({ sent: 4, failed: 0, capped: false }) }).text).toBe(
      "Tables published. 4 people were emailed."
    );
  });

  it("warns when emails did not go out", () => {
    expect(publishedNotice({ changed: 5, ...emailOutcome({ sent: 0, failed: 0, capped: true }) }).kind).toBe("warning");
    expect(publishedNotice({ changed: 5, ...emailOutcome(null) }).kind).toBe("warning");
  });

  it("says so when no one's table changed", () => {
    expect(publishedNotice({ changed: 0, ...emailOutcome({ sent: 0, failed: 0, capped: false }) }).text).toBe(
      "Tables published. No one's table changed."
    );
  });
});

describe("deletedNotice", () => {
  it("only succeeds when everyone at the date's suppers was emailed", () => {
    expect(deletedNotice(emailOutcome({ sent: 3, failed: 0, capped: false }))).toEqual({ kind: "success", text: "Date deleted." });
    expect(deletedNotice(emailOutcome({ sent: 2, failed: 1, capped: false }))).toEqual({
      kind: "warning",
      text: "Date deleted. Some emails didn't go out. Let the tables know their supper is off.",
    });
    expect(deletedNotice(emailOutcome(null)).text).toBe("Date deleted. No emails went out. Let the tables know their supper is off.");
    expect(deletedNotice(emailOutcome({ sent: 0, failed: 0, capped: true })).text).toContain("email limit");
  });
});

describe("emails kept until the daily email limit resets", () => {
  it("are counted in the notice and are not a failure", () => {
    const outcome = emailOutcome({ sent: 4, failed: 0, queued: 2, capped: false });
    expect(outcome).toEqual({ sent: 4, queued: 2, capped: false, unsent: false });
    expect(publishedNotice({ changed: 6, ...outcome }).text).toBe(
      "Tables published. 4 people were emailed. 2 emails go out when the daily email limit resets.",
    );
    expect(movedNotice("Supper moved.", emailOutcome({ sent: 0, failed: 0, queued: 1, capped: false })).text).toBe(
      "Supper moved. 1 email goes out when the daily email limit resets.",
    );
    expect(deletedNotice(outcome).text).toBe("Date deleted. 2 emails go out when the daily email limit resets.");
  });

  it("are counted in a warning too, after its follow-up", () => {
    const outcome = emailOutcome({ sent: 1, failed: 1, queued: 2, capped: false });
    expect(movedNotice("Supper moved.", outcome)).toEqual({
      kind: "warning",
      text: "Supper moved. Some emails didn't go out. Let the table know the new date. 2 emails go out when the daily email limit resets.",
    });
    expect(publishedNotice({ changed: 4, ...outcome }).text).toBe(
      "Tables published. Some emails didn't go out. Let the people at the tables know. 2 emails go out when the daily email limit resets.",
    );
    expect(deletedNotice(outcome).text).toBe(
      "Date deleted. Some emails didn't go out. Let the tables know their supper is off. 2 emails go out when the daily email limit resets.",
    );
  });
});
