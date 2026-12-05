import { giveFunds, type FundMethodRow, type FundRow, type GiveRead } from "@/data/giving";

import { demoStoredPhoto } from "./photos";
import { DEMO_GROUPS, DEMO_PEOPLE } from "./seedPeople";

const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((group) => group.id);

const AVA = "a0000000-0000-0000-0000-000000000101";
const NOAH = "a0000000-0000-0000-0000-000000000102";
const HENRY = "a0000000-0000-0000-0000-000000000111";
const CHLOE = "a0000000-0000-0000-0000-000000000112";

type Steward = NonNullable<FundRow["steward"]>;

function seededSteward(id: string): Steward {
  const person = DEMO_PEOPLE.find((p) => p.id === id)!;
  return {
    id,
    first_name: person.first_name,
    last_name: person.last_name,
    preferred_name: null,
    suffix: null,
    avatar_url: demoStoredPhoto(id),
  };
}

/** A last day some months off, so the fund always shows its Through date. */
function lastDay(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 4, 0)).toISOString().slice(0, 10);
}

type SeedFund = Pick<FundRow, "id" | "name" | "description" | "steward_role"> & {
  groupId: string;
  stewardId: string;
  coStewardId?: string;
  ends?: true;
  /** Accounts in the order shown; every one is made up. */
  methods: [FundMethodRow["method"], string][];
};

const FUNDS: SeedFund[] = [
  {
    id: "91000000-0000-0000-0000-000000000001",
    groupId: GROUP_A,
    name: "Benevolence Fund",
    description: "Helps people in the group with an unexpected need.",
    stewardId: AVA,
    coStewardId: NOAH,
    steward_role: "Treasurer",
    methods: [
      ["venmo", "@sample-benevolence"],
      ["paypal", "samplebenevolence"],
      ["zelle", "giving@example.test"],
    ],
  },
  {
    id: "91000000-0000-0000-0000-000000000002",
    groupId: GROUP_A,
    name: "Summer Mission Trip",
    description: "Travel and supplies for the team going this summer.",
    stewardId: CHLOE,
    steward_role: null,
    ends: true,
    methods: [
      ["cashapp", "$samplemission"],
      ["wallet", "555-0105"],
    ],
  },
  {
    id: "91000000-0000-0000-0000-000000000003",
    groupId: GROUP_B,
    name: "Class Coffee Fund",
    description: null,
    stewardId: HENRY,
    steward_role: null,
    methods: [["venmo", "@sample-coffee"]],
  },
];

/**
 * The demo group's funds, through the same rules as a real read. The demo church lets members add their own.
 * `steward` returns a recipient's profile as it stands, since a real read joins it.
 */
export function demoGive(
  groupId: string,
  steward: (id: string) => Steward = seededSteward,
  now: Date = new Date(),
): GiveRead {
  const seeded = FUNDS.filter((fund) => fund.groupId === groupId);
  const rows = seeded.map(
    (fund): FundRow => ({
      id: fund.id,
      name: fund.name,
      description: fund.description,
      retire_on: fund.ends ? lastDay(now) : null,
      steward_id: fund.stewardId,
      steward_role: fund.steward_role,
      needs_review: false,
      steward: steward(fund.stewardId),
      co_steward: fund.coStewardId ? steward(fund.coStewardId) : null,
    }),
  );
  const methods = seeded.flatMap((fund) =>
    fund.methods.map(
      ([method, custom_handle], display_order): FundMethodRow => ({ fund_id: fund.id, method, custom_handle, display_order }),
    ),
  );
  return { funds: giveFunds(rows, methods), canAdd: true };
}
