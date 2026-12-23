import { describe, expect, it } from "vitest";
import { mergeDirectory } from "@/components/directory/mergeDirectory";
import type { LiveDirectory } from "@/lib/integrations/records/livePlan";
import { hiddenDirectoryRow } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";
import type { DirectoryProfile } from "@/lib/types";

const birthday = { state: "shown", value: { month: 4, day: 9 } };
const live = {
  mode: "live",
  people: { ava: { birthday }, hana: { birthday } },
  households: {},
  children: {},
} as unknown as LiveDirectory;
const ava = { id: "ava", birth_month: null, birth_day: null } as unknown as DirectoryProfile;
const hana = hiddenDirectoryRow(hiddenPerson("hana"));

describe("mergeDirectory", () => {
  it("fills in a live birthday, but never on a hidden person's row", () => {
    const { people, listed } = mergeDirectory([ava], [hana], [], live);
    expect(people.map((p) => [p.id, p.birth_month, p.birth_day])).toEqual([
      ["ava", 4, 9],
      ["hana", null, null],
    ]);
    expect(listed.map((p) => p.id)).toEqual(["ava"]);
  });
});
