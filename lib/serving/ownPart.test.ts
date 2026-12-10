import { describe, expect, it } from "vitest";
import { othersWhoStay, peopleOn, staysLine, whoStays } from "./ownPart";

const me = { id: "me", family_id: "fam-1", relationship: "primary" };
const ids = (people: { id: string }[]) => people.map((p) => p.id);

describe("othersWhoStay", () => {
  it("leaves nobody on a date that holds the member alone", () => {
    expect(othersWhoStay(me, [me])).toEqual([]);
  });

  it("does not count the member's spouse, on the team or not", () => {
    const spouse = { id: "sp", family_id: "fam-1", relationship: "spouse" };
    expect(othersWhoStay(me, [me, spouse])).toEqual([]);
    expect(othersWhoStay(me, [spouse])).toEqual([]);
  });

  it("counts someone who has moved to another household", () => {
    const former = { id: "ex", family_id: "fam-2", relationship: "primary" };
    expect(ids(othersWhoStay(me, [me, former]))).toEqual(["ex"]);
  });

  it("counts someone in the household who is no longer the spouse", () => {
    const former = { id: "ex", family_id: "fam-1", relationship: "other" };
    expect(ids(othersWhoStay(me, [me, former]))).toEqual(["ex"]);
  });

  it("counts someone with no household", () => {
    const former = { id: "ex", family_id: null, relationship: null };
    expect(ids(othersWhoStay(me, [me, former]))).toEqual(["ex"]);
  });

  it("counts everyone else when the member is not one of a household's couple", () => {
    const child = { id: "me", family_id: "fam-1", relationship: "child" };
    const parent = { id: "p", family_id: "fam-1", relationship: "primary" };
    expect(ids(othersWhoStay(child, [child, parent]))).toEqual(["p"]);
    const alone = { id: "me", family_id: null, relationship: null };
    expect(ids(othersWhoStay(alone, [alone, parent]))).toEqual(["p"]);
  });

  it("counts the former spouse on a date the member only signed up for", () => {
    const former = { id: "ex", family_id: "fam-2", relationship: "primary" };
    expect(ids(othersWhoStay(me, [former]))).toEqual(["ex"]);
  });
});

describe("whoStays", () => {
  const spouse = { id: "sp", family_id: "fam-1", relationship: "spouse" };
  const other = { id: "o", family_id: null, relationship: null };

  it("leaves nobody when only the member and their spouse are on the date", () => {
    expect(whoStays(me, [me, spouse])).toEqual([]);
  });

  it("names the spouse with everyone else once someone else is on the date", () => {
    expect(ids(whoStays(me, [me, spouse, other]))).toEqual(["sp", "o"]);
  });
});

describe("peopleOn", () => {
  it("keeps someone whose profile can't be read, as nobody's spouse", () => {
    const people = peopleOn([
      { profile_id: "me", profiles: me },
      { profile_id: "hidden", profiles: null },
    ]);
    expect(ids(othersWhoStay(me, people))).toEqual(["hidden"]);
  });
});

describe("staysLine", () => {
  it("names who stays", () => {
    expect(staysLine(["Lena Reyes"])).toBe("Lena Reyes stays on this date.");
    expect(staysLine(["Lena Reyes", "Someone"])).toBe("Lena Reyes and Someone stay on this date.");
    expect(staysLine([])).toBe("");
  });
});
