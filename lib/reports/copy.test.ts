import { describe, expect, it } from "vitest";
import { blockBody, blockedNotice, deleteLabel, firstName, reportTitle, wherePosted } from "./copy";

describe("report copy", () => {
  it("says where each kind was posted", () => {
    expect(wherePosted("prayer_request", { groupName: "Grace" })).toBe("Prayer request in Grace");
    expect(wherePosted("prayer_comment", { groupName: "Grace" })).toBe("Comment on a prayer request in Grace");
    expect(wherePosted("announcement_comment", { groupName: "Grace", parentTitle: "Picnic" })).toBe(
      "Comment on “Picnic” in Grace",
    );
    expect(wherePosted("announcement_comment")).toBe("Comment on an announcement");
    expect(wherePosted("profile", { groupName: "Grace" })).toBe("Directory");
  });

  it("names what is reported and what a church admin deletes", () => {
    expect(reportTitle("prayer_request")).toBe("Report prayer request");
    expect(reportTitle("announcement_comment")).toBe("Report comment");
    expect(reportTitle("profile", "Ana")).toBe("Report Ana’s profile");
    expect(["prayer_request", "prayer_comment", "profile"].map((k) => deleteLabel(k as never))).toEqual([
      "Delete request",
      "Delete comment",
      "Delete photo",
    ]);
  });

  it("uses the name a person goes by", () => {
    expect(firstName({ first_name: "Daniel", last_name: "Hale", preferred_name: "Danny" })).toBe("Danny");
    expect(firstName({ first_name: "Ana", last_name: "Okafor" })).toBe("Ana");
  });

  it("mentions Messages only when the church has it on", () => {
    expect(blockBody(false)).not.toContain("Messages");
    expect(blockBody(true)).toContain("In Messages");
    expect(blockBody(false)).toMatch(/They aren’t told\.$/);
  });

  it("names what a block leaves showing", () => {
    expect(blockBody(false)).toContain("Anonymous requests, comments with the name hidden, and posts in groups where you lead or moderate still show.");
    expect(blockedNotice("Sam")).toContain("except anonymous ones and posts in groups where you lead or moderate");
  });
});
