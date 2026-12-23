import type { DirectoryPerson, DirectoryRead } from "@/data/types";
import type { LiveDirectoryOn } from "@/shared/livePlan";

import { mergeDirectory } from "./mergeDirectory";

const birthday = { state: "shown", value: { month: 4, day: 9 } };
const live = {
  mode: "live",
  people: { ava: { birthday }, hana: { birthday } },
  households: {},
  children: {},
} as unknown as LiveDirectoryOn;
const person = (id: string, over: Partial<DirectoryPerson> = {}) =>
  ({ id, birth_month: null, birth_day: null, ...over }) as unknown as DirectoryPerson;
const read = {
  people: [person("hana", { hidden: true }), person("ava")],
  households: [],
} as unknown as DirectoryRead;

describe("mergeDirectory", () => {
  it("fills in a live birthday, but never on a hidden person's row or on a saved contact", () => {
    const { people, held } = mergeDirectory(read, live);
    expect(people.map((p) => [p.id, p.birth_month, p.birth_day])).toEqual([
      ["ava", 4, 9],
      ["hana", null, null],
    ]);
    expect(held.people.map((p) => [p.id, p.birth_month])).toEqual([["ava", null]]);
  });
});
