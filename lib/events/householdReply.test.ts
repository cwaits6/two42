import { describe, expect, it } from "vitest";
import { householdOrder, householdSummary, joinNames, nextStatus, shownStatus } from "./householdReply";

const person = (id: string, first_name: string | null, preferred_name: string | null = null, last_name: string | null = "Stone") => ({
  id,
  first_name,
  last_name,
  preferred_name,
});
const ME = person("me", "Henry");
const CHLOE = person("c", "Chloe");
const SAM = person("s", "Samuel", "Sam");

describe("shownStatus", () => {
  it("is the answer every chosen person holds", () => {
    expect(shownStatus({ me: "yes", c: "yes", s: "no" }, ["me", "c"])).toBe("yes");
  });

  it("is none when their answers differ", () => {
    expect(shownStatus({ me: "yes", c: "no" }, ["me", "c"])).toBeNull();
  });

  it("is none when one of them has no answer, whichever comes first", () => {
    expect(shownStatus({ me: "yes" }, ["me", "c"])).toBeNull();
    expect(shownStatus({ me: "yes", c: null }, ["c", "me"])).toBeNull();
  });

  it("is the member's own answer with only them chosen", () => {
    expect(shownStatus({ me: "maybe", c: "no" }, ["me"])).toBe("maybe");
    expect(shownStatus({ c: "no" }, ["me"])).toBeNull();
  });

  it("is none with nobody chosen", () => {
    expect(shownStatus({ me: "yes" }, [])).toBeNull();
  });
});

describe("nextStatus", () => {
  it("clears the answer shown and sets any other", () => {
    expect(nextStatus("yes", "yes")).toBeNull();
    expect(nextStatus("yes", "maybe")).toBe("maybe");
    expect(nextStatus(null, "no")).toBe("no");
  });
});

describe("householdOrder", () => {
  it("puts the member first, then the others by the first name they go by", () => {
    const zed = person("z", "Aaron", "Zed");
    expect(householdOrder([zed, SAM, ME, CHLOE], "me").map((p) => p.id)).toEqual(["me", "c", "s", "z"]);
  });
});

describe("joinNames", () => {
  it("joins one, two and three names", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["You"])).toBe("You");
    expect(joinNames(["You", "Chloe"])).toBe("You and Chloe");
    expect(joinNames(["You", "Chloe", "Sam"])).toBe("You, Chloe and Sam");
  });
});

describe("householdSummary", () => {
  it("gives a line to each answer someone holds, Going then Maybe then Can't go, the member first", () => {
    expect(householdSummary({ s: "yes", me: "yes", c: "yes" }, "me", [SAM, CHLOE, ME])).toEqual([
      { status: "yes", names: "You, Chloe and Sam" },
    ]);
    expect(householdSummary({ me: "no", c: "yes", s: "maybe" }, "me", [ME, CHLOE, SAM])).toEqual([
      { status: "yes", names: "Chloe" },
      { status: "maybe", names: "Sam" },
      { status: "no", names: "You" },
    ]);
  });

  it("is empty when nobody has answered", () => {
    expect(householdSummary({ me: null }, "me", [ME, CHLOE])).toEqual([]);
  });

  it("names a person with no first name by their full name", () => {
    expect(householdSummary({ x: "yes" }, "me", [ME, person("x", null, null, "Stone")])).toEqual([
      { status: "yes", names: "Stone" },
    ]);
  });
});
