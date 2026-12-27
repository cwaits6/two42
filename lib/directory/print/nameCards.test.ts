import { describe, expect, it } from "vitest";
import { buildNameCards, mirrored, nameCardSheets, type NameCard, type NameCardPerson } from "./nameCards";

const person = (id: string, first_name: string, last_name: string, extra: Partial<NameCardPerson> = {}): NameCardPerson => ({
  id,
  first_name,
  last_name,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  ...extra,
});
const ONE = [{ id: "g1", name: "Young Couples" }];
const TWO = [...ONE, { id: "g2", name: "Bible Study" }];
const card = (n: number): NameCard => ({ name: `Person ${n}`, initials: `P${n}`, photo: null, groups: [] });
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(i + 1));

describe("buildNameCards", () => {
  it("makes one card for a person in two chosen groups, with both names A to Z", () => {
    const made = buildNameCards({
      groups: TWO,
      rosters: new Map([["g1", ["a", "b"]], ["g2", ["a"]]]),
      people: [person("a", "Ada", "Barnes"), person("b", "Cy", "Dale"), person("a", "Ada", "Barnes")],
    });
    expect(made.map((c) => [c.name, c.groups])).toEqual([
      ["Ada Barnes", ["Bible Study", "Young Couples"]],
      ["Cy Dale", ["Young Couples"]],
    ]);
  });

  it("names no group when one is chosen", () => {
    const made = buildNameCards({ groups: ONE, rosters: new Map([["g1", ["a"]]]), people: [person("a", "Ada", "Barnes")] });
    expect(made).toEqual([{ name: "Ada Barnes", initials: "AB", photo: null, groups: [] }]);
  });

  it("orders by last name, then the first name the directory shows, whatever the letter case", () => {
    const people = [
      person("1", "Zed", "Barnes"),
      person("2", "Aaron", "Barnes", { preferred_name: "Mick" }),
      person("3", "Beth", "barnes"),
      person("4", "Zoe", "Adams", { suffix: "Jr." }),
    ];
    const made = buildNameCards({ groups: ONE, rosters: new Map([["g1", ["1", "2", "3", "4"]]]), people });
    expect(made.map((c) => c.name)).toEqual(["Zoe Adams Jr.", "Beth barnes", "Mick Barnes", "Zed Barnes"]);
  });

  it("leaves out anyone on none of the chosen rosters, and has no limit on people", () => {
    const people = Array.from({ length: 250 }, (_, i) => person(`p${i}`, "Ada", `Name${i}`));
    const rosters = new Map([["g1", people.map((p) => p.id)]]);
    expect(buildNameCards({ groups: ONE, rosters, people: [...people, person("x", "Not", "Here")] })).toHaveLength(250);
    expect(buildNameCards({ groups: ONE, rosters: new Map([["g1", []]]), people })).toEqual([]);
  });

  it("copies nothing of a person but their name, initials, photo and groups", () => {
    const full = { ...person("a", "Ada", "Barnes", { avatar_url: "photo" }), email: "ada@example.com", phone_mobile: "555-0100" };
    const made = buildNameCards({ groups: TWO, rosters: new Map([["g1", ["a"]]]), people: [full] });
    expect(made).toEqual([{ name: "Ada Barnes", initials: "AB", photo: "photo", groups: ["Young Couples"] }]);
  });
});

describe("the sheets", () => {
  it.each([[0, 0], [1, 1], [8, 1], [9, 2]])("puts %i cards on %i sheets of eight slots", (count, sheets) => {
    const made = nameCardSheets(cards(count));
    expect(made).toHaveLength(sheets);
    for (const sheet of made) expect(sheet).toHaveLength(8);
    expect(made.flat().filter(Boolean)).toHaveLength(count);
  });

  it.each([1, 3, 8, 9])("puts each name behind its face when %i cards flip on the long edge", (count) => {
    for (const front of nameCardSheets(cards(count))) {
      const back = mirrored(front);
      expect(back).toHaveLength(8);
      front.forEach((face, slot) => {
        const row = Math.floor(slot / 2);
        const column = slot % 2;
        expect(back[row * 2 + (1 - column)]).toBe(face);
      });
    }
  });
});
