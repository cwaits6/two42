import type { ReplySummary, RsvpStatus } from "@/data/types";

import { heldStatuses, withHouseholdReply } from "./householdReplies";

const named = (id: string) => ({ id, first_name: id, last_name: null, preferred_name: null, suffix: null, avatar_url: null });
const person = (id: string, status: RsvpStatus | null) => ({ ...named(id), status });

// Ada is outside the household; the member said Maybe and their spouse Going.
const replies: ReplySummary = {
  going: 2,
  maybe: 1,
  goingNames: [named("ada"), named("spouse")],
  maybeNames: [named("me")],
  mine: "maybe",
  household: [person("me", "maybe"), person("spouse", "yes")],
};

describe("withHouseholdReply", () => {
  it("moves each person from the answer they held, and leaves everyone else", () => {
    const after = withHouseholdReply(replies, "me", ["me", "spouse"], "yes");
    expect(after).toMatchObject({ going: 3, maybe: 0, mine: "yes" });
    expect(after.goingNames.map((p) => p.id)).toEqual(["ada", "me", "spouse"]);
    expect(after.maybeNames).toEqual([]);
    expect(heldStatuses(after, "me")).toEqual({ me: "yes", spouse: "yes" });
  });

  it("keeps the member's own answer when the save is for others", () => {
    const after = withHouseholdReply(replies, "me", ["spouse"], "no");
    expect(after).toMatchObject({ going: 1, maybe: 1, mine: "maybe" });
    expect(after.goingNames.map((p) => p.id)).toEqual(["ada"]);
    expect(heldStatuses(after, "me")).toEqual({ me: "maybe", spouse: "no" });
  });

  it("clears both", () => {
    expect(withHouseholdReply(replies, "me", ["me", "spouse"], null)).toMatchObject({ going: 1, maybe: 0, mine: null });
  });

  it("counts nobody twice when a refresh has already landed the saved answer", () => {
    const after = withHouseholdReply(replies, "me", ["me", "spouse"], "yes");
    expect(withHouseholdReply(after, "me", ["me", "spouse"], "yes")).toEqual(after);
  });

  it("follows the member's own answer when no household was read", () => {
    const alone = { ...replies, household: [] };
    expect(withHouseholdReply(alone, "me", ["me"], "yes")).toMatchObject({ going: 3, maybe: 0, mine: "yes" });
  });

  it("leaves the others as read when the read lists nobody else", () => {
    const closed = { ...replies, household: [] };
    const after = withHouseholdReply(closed, "me", ["me", "spouse"], "yes");
    expect(after).toMatchObject({ going: 3, maybe: 0, mine: "yes" });
    expect(after.goingNames.map((p) => p.id)).toEqual(["ada", "spouse"]);
  });

  it("moves a host's household between every list, and back to No reply yet when cleared", () => {
    const hosted: ReplySummary = { ...replies, host: { no: 1, noReply: 1, noNames: [named("bo")], noReplyNames: [named("cy")] } };
    const no = withHouseholdReply(hosted, "me", ["spouse"], "no");
    expect(no.host).toMatchObject({ no: 2, noReply: 1 });
    expect(no.host!.noNames.map((p) => p.id)).toEqual(["bo", "spouse"]);
    const cleared = withHouseholdReply(no, "me", ["me", "spouse"], null);
    expect(cleared).toMatchObject({ going: 1, maybe: 0, host: { no: 1, noReply: 3 } });
    expect(cleared.host!.noReplyNames.map((p) => p.id)).toEqual(["cy", "me", "spouse"]);
  });

  it("moves the counts and adds no name while the names are kept back", () => {
    const hidden: ReplySummary = { ...replies, namesHidden: true, goingNames: [], maybeNames: [] };
    expect(withHouseholdReply(hidden, "me", ["me", "spouse"], "yes")).toMatchObject({ going: 3, maybe: 0, goingNames: [], maybeNames: [], namesHidden: true });
  });
});
