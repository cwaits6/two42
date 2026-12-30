import { describe, expect, it } from "vitest";
import {
  adminRelationships,
  askErrorMessage,
  familyLabel,
  familyOf,
  familyOthersSee,
  gotLine,
  gotLineFor,
  hiddenLine,
  orderFamily,
  PERSON_HIDDEN_LINE,
  questionHouseholds,
  refusalMessage,
  removeBody,
  requestLine,
  SEND_FAILED,
  showsAsLine,
  toggleChoice,
  VIEWER_HIDDEN_LINE,
  waitingLine,
  type FamilyRow,
  type FoundPerson,
  type VisibleFamilyLink,
} from "./links";

const row = (id: string, first: string, over: Partial<FamilyRow> = {}): FamilyRow => ({
  kind: "link",
  id,
  person_id: `p-${id}`,
  person_is: "parent",
  first_name: first,
  last_name: "Sample",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  gender: null,
  has_login: true,
  person_hidden: false,
  viewer_hidden: false,
  ...over,
});

const link = (parent: string, child: string, gender: VisibleFamilyLink["child_gender"] = null): VisibleFamilyLink => ({
  parent_id: parent,
  parent_first_name: parent,
  parent_last_name: "Sample",
  parent_preferred_name: null,
  parent_suffix: null,
  child_id: child,
  child_first_name: child,
  child_last_name: "Sample",
  child_preferred_name: null,
  child_suffix: null,
  child_gender: gender,
});

describe("the order of a family", () => {
  it("puts requests got first, then parents and children by the name shown, then requests sent", () => {
    const { got, links, sent } = orderFamily([
      row("1", "Zed", { person_is: "child" }),
      row("2", "Walter", { preferred_name: "Al" }),
      row("3", "Bea"),
      row("4", "Cy", { kind: "sent" }),
      row("5", "Dee", { kind: "got" }),
      row("6", "Ann", { person_is: "child" }),
    ]);
    expect(got.map((r) => r.id)).toEqual(["5"]);
    expect(links.map((r) => r.id)).toEqual(["2", "3", "6", "1"]);
    expect(sent.map((r) => r.id)).toEqual(["4"]);
  });
});

describe("the section on an entry", () => {
  const links = [link("Mo", "Ann", "female"), link("Mo", "Bob", "male"), link("Mo", "Al"), link("Gil", "Mo"), link("Fay", "Mo")];

  it("lists parents first, then children, each by first name and labelled by gender", () => {
    expect(familyOf("Mo", links).map((p) => [p.id, p.label])).toEqual([
      ["Fay", "Parent"],
      ["Gil", "Parent"],
      ["Al", "Child"],
      ["Ann", "Daughter"],
      ["Bob", "Son"],
    ]);
  });

  it("is empty for someone in no link", () => {
    expect(familyOf("Nobody", links)).toEqual([]);
  });

  it("previews only what others could see", () => {
    const rows = [
      row("1", "Ann"),
      row("2", "Hid", { person_hidden: true }),
      row("3", "Home"),
      row("4", "Asked", { kind: "sent" }),
    ];
    expect(familyOthersSee(rows, new Set(["p-3"])).map((p) => p.first_name)).toEqual(["Ann"]);
    expect(familyOthersSee(rows.map((r) => ({ ...r, viewer_hidden: true })), new Set())).toEqual([]);
  });
});

describe("a row's words", () => {
  it("labels by gender, and a parent always as Parent", () => {
    expect(familyLabel({ person_is: "child", gender: "male" })).toBe("Son");
    expect(familyLabel({ person_is: "child", gender: "female" })).toBe("Daughter");
    expect(familyLabel({ person_is: "child", gender: null })).toBe("Child");
    expect(familyLabel({ person_is: "parent", gender: "female" })).toBe("Parent");
  });

  it("says who a request waits for, a church admin when the person has no account", () => {
    expect(waitingLine(row("1", "Ann", { kind: "sent" }))).toBe("Waiting for Ann to accept");
    expect(waitingLine(row("1", "Ann", { kind: "sent", has_login: false }))).toBe(
      "Waiting for a church admin to accept for Ann",
    );
  });

  it("says which way a request goes, to the person asked and to a church admin", () => {
    expect(gotLine(row("1", "Ann", { person_is: "child" }))).toBe("Ann Sample says you are their parent.");
    expect(gotLine(row("1", "Ann", { person_is: "parent" }))).toBe("Ann Sample says you are their child.");
    expect(gotLineFor(row("1", "Ann", { person_is: "child" }), { first_name: "Nob", last_name: "Rowe" })).toBe(
      "Ann Sample says Nob is their parent.",
    );
    const name = (first: string, last: string) => ({ first_name: first, last_name: last });
    expect(
      requestLine({ id: "1", created_at: "", asked_is: "parent", asker: name("Dan", "Rowe"), asked: name("Nob", "Rowe") }),
    ).toBe("Dan Rowe says Nob Rowe is their parent.");
  });

  it("explains a hidden link by whose hiding it is, and a request not at all", () => {
    expect(hiddenLine(row("1", "Ann"))).toBeNull();
    expect(hiddenLine(row("1", "Ann", { person_hidden: true }))).toBe(PERSON_HIDDEN_LINE);
    expect(hiddenLine(row("1", "Ann", { person_hidden: true, viewer_hidden: true }))).toBe(VIEWER_HIDDEN_LINE);
    expect(hiddenLine(row("1", "Ann", { kind: "sent", viewer_hidden: true }))).toBeNull();
  });

  it("names the church admin's choices for the member the page is about", () => {
    expect(adminRelationships({ first_name: "Nob", last_name: "Rowe" })).toEqual([
      { value: "parent", label: "Parent of Nob" },
      { value: "child", label: "Child of Nob" },
    ]);
  });

  it("says what a removal ends", () => {
    expect(removeBody(row("1", "Ann", { person_is: "child" }))).toBe(
      "Ann no longer shows as your child, and you no longer show as theirs. Ann isn't told.",
    );
  });
});

describe("why someone can't be asked", () => {
  const ann = { id: "a", first_name: "Ann", last_name: "Sample", avatar_url: null, has_login: true };

  it.each([
    ["family", "FL002", "Ann is already in your family."],
    ["household", "FL003", "Ann is in your household."],
    ["asked", "FL004", "You already asked Ann."],
    ["blocked", "FL005", "You blocked Ann. Unblock them to ask."],
  ])("says the same for %s when chosen and when the server refuses", (refusal, code, message) => {
    expect(refusalMessage({ ...ann, refusal })).toBe(message);
    expect(askErrorMessage(code, ann)).toBe(message);
  });

  it("says nothing about someone who can be asked, and nothing special about any other failure", () => {
    expect(refusalMessage({ ...ann, refusal: null })).toBeNull();
    expect(askErrorMessage("FL001", ann)).toBe(SEND_FAILED);
    expect(askErrorMessage(undefined, ann)).toBe(SEND_FAILED);
  });
});

describe("the question in setup", () => {
  const person = (id: string, relationship: string | null, over: Partial<FoundPerson> = {}): FoundPerson => ({
    id,
    name: id,
    relationship,
    can_link: true,
    in_family: false,
    ...over,
  });
  const listed = (...households: FoundPerson[][]) =>
    questionHouseholds(households.map((members, i) => ({ id: `h${i}`, family_name: `Home ${i}`, members }))).map((h) => [
      h.name,
      h.people.map((p) => p.id),
    ]);

  it("lists only the Primary and the Spouse of a household with either", () => {
    expect(listed([person("a", "primary"), person("b", "spouse"), person("c", "child")])).toEqual([[null, ["a", "b"]]]);
    expect(listed([person("b", "spouse"), person("c", "child")])).toEqual([[null, ["b"]]]);
  });

  it("lists everyone who can be linked in a household with neither", () => {
    expect(listed([person("a", "parent"), person("b", "other", { can_link: false }), person("c", null)])).toEqual([
      [null, ["a", "c"]],
    ]);
  });

  it("doesn't fall back to everyone when the Primary is already family", () => {
    expect(listed([person("a", "primary", { in_family: true, can_link: false }), person("c", "child")])).toEqual([]);
  });

  it("names the households only when it lists two or more", () => {
    const empty = [person("z", "primary", { can_link: false })];
    expect(listed([person("a", "primary")], [person("b", "primary")])).toEqual([["Home 0", ["a"]], ["Home 1", ["b"]]]);
    expect(listed([person("a", "primary")], empty)).toEqual([[null, ["a"]]]);
    expect(listed(empty)).toEqual([]);
  });

  it("chooses with one tap, clears with a second and changes with the other", () => {
    const chosen = toggleChoice({}, "a", "parent");
    expect(chosen).toEqual({ a: "parent" });
    expect(toggleChoice(chosen, "a", "child")).toEqual({ a: "child" });
    expect(toggleChoice(chosen, "a", "parent")).toEqual({});
  });

  it("says how the person will show from their gender", () => {
    expect(showsAsLine("male")).toBe("You'll show as their son.");
    expect(showsAsLine("female")).toBe("You'll show as their daughter.");
    expect(showsAsLine(null)).toBe("You'll show as their child.");
  });
});
