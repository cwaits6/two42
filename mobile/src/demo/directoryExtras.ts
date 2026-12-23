// What the demo backend adds to the seeded people so the Directory's filters, full entries and church
// records notices have something to show. Genders and graduation years are the seed's; the team
// members, labels, suggested child and church records details are the demo's own, since the seed has none.
import type { Gender } from "@/data/types";

const male = ["Noah", "Ethan", "Owen", "Henry", "Caleb", "Isaac", "Leo", "Oliver", "Walter"];
const female = ["Ava", "Mia", "Grace", "Chloe", "Zoe", "Hannah", "Amelia", "Ivy"];

/** A seeded account's gender by first name; Ruth has none, so Male and Female each leave her out. */
export function demoGender(firstName: string): Gender | null {
  if (male.includes(firstName)) return "male";
  return female.includes(firstName) ? "female" : null;
}

/** Graduation years of the seeded children, by person id. */
export const DEMO_GRADUATION_YEARS: Record<string, number> = {
  "d0000000-0000-0000-0000-000000000003": 2035,
  "d0000000-0000-0000-0000-000000000004": 2038,
  "d0000000-0000-0000-0000-000000000007": 2036,
  "d0000000-0000-0000-0000-000000000013": 2031,
  "d0000000-0000-0000-0000-000000000014": 2033,
  "d0000000-0000-0000-0000-000000000015": 2036,
  "d0000000-0000-0000-0000-000000000023": 2039,
  "d0000000-0000-0000-0000-000000000027": 2032,
  "d0000000-0000-0000-0000-000000000028": 2034,
};

const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
const AVA = "a0000000-0000-0000-0000-000000000101";
const MIA = "a0000000-0000-0000-0000-000000000105";
const GRACE = "a0000000-0000-0000-0000-000000000109";
const HENRY = "a0000000-0000-0000-0000-000000000111";
const CHLOE = "a0000000-0000-0000-0000-000000000112";

/** Ruth hides her details, so her group sees her name and photo alone. The seed hides nobody. */
export const DEMO_HIDDEN_PERSON = "a0000000-0000-0000-0000-000000000120";

type DemoTeam = { id: string; groupId: string; name: string; color: string | null; icon: string | null; members: string[] };
export type DemoLabel = { id: string; groupId: string; name: string; color: string | null; members: string[] };

export const DEMO_TEAMS: DemoTeam[] = [
  {
    id: "b0000000-0000-0000-0000-000000000001",
    groupId: GROUP_A,
    name: "Serving Team",
    color: "#7C9885",
    icon: "hands",
    members: [AVA, GRACE, HENRY],
  },
  {
    id: "b0000000-0000-0000-0000-000000000002",
    groupId: GROUP_A,
    name: "Hospitality",
    color: "#B85C38",
    icon: null,
    members: [MIA, HENRY, CHLOE],
  },
];

export const DEMO_LABELS: DemoLabel[] = [
  { id: "b1000000-0000-0000-0000-0000000000a1", groupId: GROUP_A, name: "Greeter", color: "#E8A33D", members: [AVA, CHLOE] },
  { id: "b1000000-0000-0000-0000-0000000000a2", groupId: GROUP_A, name: "New here", color: null, members: [MIA] },
];

/** The member the simulator flow signs in as, whose church filled in a detail and suggests a child. */
export const DEMO_RECORDS_MEMBER = HENRY;
export const DEMO_RECORDS_HOUSEHOLD = "f0000000-0000-0000-0000-000000000005";
/** The child in that household whose grade the church's records could not give. */
export const DEMO_UNAVAILABLE_GRADE = "d0000000-0000-0000-0000-000000000015";

export const DEMO_SUGGESTED_CHILD = {
  id: "5c000000-0000-0000-0000-000000000001",
  first_name: "Emma",
  last_name: "Mockingham",
  birth_month: 5,
  birth_day: 9,
  graduation_year: 2037,
};
