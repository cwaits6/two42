import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { celebrationSections, coupleName } from "@/shared/celebrations";
import { calendarDate } from "@/shared/directoryDates";

import { anniversaryEntries, birthdayEntries, churchToday } from "./celebrationEntries";

const NOV_3 = calendarDate("2026-11-03");

function person(id: string, birth: [number | null, number | null] | null): DirectoryPerson {
  return {
    id,
    first_name: id,
    last_name: "Person",
    preferred_name: null,
    birth_month: birth?.[0] ?? null,
    birth_day: birth?.[1] ?? null,
  } as DirectoryPerson;
}

function household(overrides: Partial<DirectoryHouseholdFull>): DirectoryHouseholdFull {
  return {
    id: "family",
    family_name: "Miller",
    anniversary_month: null,
    anniversary_day: null,
    anniversary_year: null,
    members: [],
    family_members_list: [],
    people: [],
    ...overrides,
  } as DirectoryHouseholdFull;
}

const asMember = (id: string, relationship: string, first_name: string) =>
  ({ id, relationship, first_name, preferred_name: null }) as DirectoryHouseholdFull["members"][number];

function record(
  overrides: Partial<DirectoryHouseholdFull["family_members_list"][number]>,
): DirectoryHouseholdFull["family_members_list"][number] {
  return {
    id: "fm",
    first_name: "Sam",
    last_name: "Miller",
    preferred_name: null,
    avatar_url: null,
    relationship: "child",
    is_class_member: true,
    birth_month: null,
    birth_day: null,
    claimed_profile_id: null,
    graduation_year: null,
    listed_as_adult: false,
    ...overrides,
  };
}

describe("birthdayEntries", () => {
  const households = [
    household({
      family_members_list: [
        record({ id: "attends", is_class_member: true, birth_month: 11, birth_day: 4 }),
        record({ id: "home", is_class_member: false, birth_month: 11, birth_day: 5 }),
        record({ id: "claimed", claimed_profile_id: "p", birth_month: 11, birth_day: 6 }),
        record({ id: "no-date" }),
      ],
    }),
  ];

  it("opens a person's profile, and the household of someone without an account", () => {
    expect(birthdayEntries([person("p", [11, 4])], households, false).map((e) => e.open)).toEqual([
      "person:p",
      "household:family",
    ]);
  });

  it("adds household members who don't attend a group only on request", () => {
    const keys = (include: boolean) => birthdayEntries([], households, include).map((e) => e.key);
    expect(keys(false)).toEqual(["fm-attends"]);
    expect(keys(true)).toEqual(["fm-attends", "fm-home"]);
  });

  it("leaves out a person whose birthday is hidden or blank, or only partly on record", () => {
    const people = [person("hidden", null), person("no-day", [11, null]), person("no-month", [null, 4])];
    expect(birthdayEntries(people, [], true)).toEqual([]);
  });

  it("never lists a claimed household record, even when its profile is not in the directory", () => {
    const unlisted = household({
      family_members_list: [record({ id: "claimed", claimed_profile_id: "unlisted", birth_month: 11, birth_day: 6 })],
    });
    expect(birthdayEntries([], [unlisted], true)).toEqual([]);
  });
});

describe("anniversaryEntries", () => {
  const couple = {
    anniversary_month: 11,
    anniversary_day: 5,
    anniversary_year: 2004,
    members: [asMember("a", "primary", "Frank"), asMember("b", "spouse", "Susan")],
  };

  it("opens the household and names the couple", () => {
    const [entry] = anniversaryEntries([household(couple)], NOV_3);
    expect(entry).toMatchObject({
      open: "household:family",
      coupleName: "Frank & Susan Miller",
      month: 11,
      day: 5,
      marriedYear: 2004,
      years: 22,
    });
  });

  it("counts the years to the next anniversary across the new year", () => {
    const [entry] = anniversaryEntries(
      [household({ ...couple, anniversary_month: 1, anniversary_day: 2 })],
      calendarDate("2026-12-29"),
    );
    expect(entry.years).toBe(23);
  });

  it("keeps a couple with no year, and leaves the year and count out", () => {
    const [entry] = anniversaryEntries([household({ ...couple, anniversary_year: null })], NOV_3);
    expect(entry).toMatchObject({ month: 11, day: 5, marriedYear: null, years: null });
  });

  it("names a spouse without an account", () => {
    const family = household({
      ...couple,
      members: [asMember("a", "primary", "Frank")],
      family_members_list: [record({ first_name: "Susan", relationship: "spouse" })],
    });
    expect(coupleName(family)).toBe("Frank & Susan Miller");
    expect(anniversaryEntries([family], NOV_3)).toHaveLength(1);
  });

  it("leaves out a household with no anniversary on record or no spouse", () => {
    const families = [
      household({ ...couple, anniversary_month: null, anniversary_day: null, anniversary_year: null }),
      household({ ...couple, members: [asMember("a", "primary", "Frank")] }),
    ];
    expect(anniversaryEntries(families, NOV_3)).toEqual([]);
  });

  const claimedSpouse = record({ first_name: "Susan", relationship: "spouse", claimed_profile_id: "b" });

  it("leaves out a couple when the viewer can see neither person", () => {
    const entries = anniversaryEntries([household({ ...couple, members: [], family_members_list: [claimedSpouse] })], NOV_3);
    for (const when of ["week", "month", "all"] as const) {
      expect(celebrationSections(entries, when, NOV_3)).toEqual([]);
    }
  });

  it("keeps a couple whose claimed spouse the viewer can't see, named by the primary alone", () => {
    const family = household({ ...couple, members: [asMember("a", "primary", "Frank")], family_members_list: [claimedSpouse] });
    expect(anniversaryEntries([family], NOV_3).map((e) => e.coupleName)).toEqual(["Frank Miller"]);
  });

  it("keeps a couple whose primary the viewer can't see, named by the spouse alone", () => {
    const family = household({ ...couple, members: [asMember("b", "spouse", "Susan")] });
    expect(anniversaryEntries([family], NOV_3).map((e) => e.coupleName)).toEqual(["Susan Miller"]);
  });
});

describe("churchToday", () => {
  it("is the church's date, not the device's or UTC's", () => {
    expect(churchToday("America/Chicago", new Date("2026-11-04T03:30:00Z"))).toEqual(calendarDate("2026-11-03"));
    expect(churchToday("Pacific/Auckland", new Date("2026-11-03T12:00:00Z"))).toEqual(calendarDate("2026-11-04"));
  });
});
