import type { Backend } from "@/data/backend";
import type { EditableFund, FundMember, FundWritesBackend } from "@/data/fundWrites";
import {
  canManageFund,
  giveFunds,
  hiddenFunds,
  managesGiving,
  type FundMethodRow,
  type FundRow,
  type GiveRead,
  type HiddenFundRow,
} from "@/data/giving";
import { failureMessage } from "@/shared/errorCopy";
import { reopenedFund } from "@/shared/givingFunds";
import { METHOD_ORDER } from "@/shared/givingMethods";
import { dayKey } from "@/shared/zone";

import type { DemoDeletions } from "./deletion";
import { DEMO_GROUPS } from "./seedPeople";

const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((group) => group.id);

const AVA = "a0000000-0000-0000-0000-000000000101";
const NOAH = "a0000000-0000-0000-0000-000000000102";
const HENRY = "a0000000-0000-0000-0000-000000000111";
const CHLOE = "a0000000-0000-0000-0000-000000000112";

type Steward = NonNullable<FundRow["steward"]>;

/** A last day some months off, so the fund always shows its Through date. */
function lastDay(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 4, 0)).toISOString().slice(0, 10);
}

type SeedFund = Pick<FundRow, "id" | "name" | "description" | "steward_role"> & {
  groupId: string;
  stewardId: string | null;
  coStewardId?: string;
  ends?: true;
  needsReview?: true;
  retired?: true;
  /** Accounts in the order shown; every one is made up. */
  methods: [FundMethodRow["method"], string][];
};

// The last two are hidden from members, so the leaders' group has a fund to review and one to reopen.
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
  {
    id: "91000000-0000-0000-0000-000000000004",
    groupId: GROUP_B,
    name: "Retreat Scholarships",
    description: "Covers the cost of the spring retreat for anyone who asks.",
    stewardId: HENRY,
    steward_role: null,
    needsReview: true,
    methods: [["paypal", "sampleretreat"]],
  },
  {
    id: "91000000-0000-0000-0000-000000000005",
    groupId: GROUP_B,
    name: "Christmas Baskets",
    description: "Food baskets for families in the neighborhood.",
    stewardId: CHLOE,
    steward_role: "Coordinator",
    retired: true,
    methods: [["zelle", "baskets@example.test"]],
  },
];

type Fund = Omit<EditableFund, "methods"> & { group_id: string; methods: FundMethodRow[] };

function seededFunds(now: Date): Fund[] {
  return FUNDS.map((fund) => ({
    id: fund.id,
    group_id: fund.groupId,
    name: fund.name,
    description: fund.description,
    steward_id: fund.stewardId,
    co_steward_id: fund.coStewardId ?? null,
    steward_role: fund.steward_role,
    retire_on: fund.ends ? lastDay(now) : null,
    needs_review: !!fund.needsReview,
    is_active: !fund.retired,
    methods: fund.methods.map(([method, custom_handle], display_order) => ({ fund_id: fund.id, method, custom_handle, display_order })),
  }));
}

type GivingDeps = {
  me: () => string;
  timeZone: string;
  /** Whether the signed-in person leads the group or holds this permission in it. */
  manages: (groupId: string, permission: "giving") => boolean;
  /** A recipient's profile as it stands, since a real read joins it. */
  steward: (id: string) => Steward;
  /** The group's members the fund form offers. */
  members: (groupId: string) => FundMember[];
  deletions?: DemoDeletions;
};

/**
 * The demo church's funds, read and written through the same rules as the
 * real ones. The demo church lets members run their own funds.
 */
export function createDemoGiving(deps: GivingDeps, now: () => Date = () => new Date()): Pick<Backend, "give"> & FundWritesBackend {
  const funds = seededFunds(now());
  let serial = funds.length;
  const today = () => dayKey(now().toISOString(), deps.timeZone);
  const stewardsCanManage = true;
  const mayManage = (groupId: string, fund: Pick<Fund, "steward_id">) =>
    canManageFund(fund, deps.me(), deps.manages(groupId, "giving"), stewardsCanManage);
  const inGroup = (groupId: string, id: string) => funds.find((f) => f.group_id === groupId && f.id === id);

  // A fund its recipient leaves goes to the second person, or to nobody, and off Give until a leader confirms it.
  const received = (profileId: string) => funds.filter((f) => f.steward_id === profileId);
  deps.deletions?.onFunds((profileId) =>
    received(profileId).map((f) => ({ name: f.name, groupId: f.group_id, recipientId: f.co_steward_id })),
  );
  deps.deletions?.onDelete((profileId) => {
    for (const fund of received(profileId)) {
      Object.assign(fund, { steward_id: fund.co_steward_id, co_steward_id: null, needs_review: true });
    }
    for (const fund of funds) if (fund.co_steward_id === profileId) fund.co_steward_id = null;
  });

  return {
    async give(_viewer, group) {
      const canManageGiving = managesGiving(group);
      const all = funds.filter((f) => f.group_id === group.groupId);
      const shown = all.filter((f) => f.is_active && (!f.retire_on || f.retire_on >= today()));
      const rows = shown.map(
        (f): FundRow => ({
          id: f.id,
          name: f.name,
          description: f.description,
          retire_on: f.retire_on,
          steward_id: f.steward_id,
          steward_role: f.steward_role,
          needs_review: f.needs_review,
          steward: f.steward_id ? deps.steward(f.steward_id) : null,
          co_steward: f.co_steward_id ? deps.steward(f.co_steward_id) : null,
        }),
      );
      const list = giveFunds(
        rows,
        shown.flatMap((f) => f.methods),
        (fund) => mayManage(group.groupId, fund),
      );
      const canAdd = canManageGiving || stewardsCanManage;
      const hidden = canAdd
        ? hiddenFunds(
            [...all]
              .sort((a, b) => Number(b.is_active) - Number(a.is_active))
              .map(
                ({ group_id: _g, methods: _m, co_steward_id: _c, description: _d, steward_id, ...f }): HiddenFundRow => ({
                  ...f,
                  steward_id,
                  steward: steward_id ? deps.steward(steward_id) : null,
                }),
              ),
            all.flatMap((f) => f.methods),
            new Set(list.map((f) => f.id)),
            deps.me(),
            canManageGiving,
          )
        : [];
      return { funds: list, canAdd, canManageGiving, stewardsCanManage, today: today(), hidden, hiddenReference: null } satisfies GiveRead;
    },

    async fundForm(_viewer, groupId, fundId) {
      const found = fundId ? inGroup(groupId, fundId) : undefined;
      return {
        members: deps.members(groupId),
        fund: found
          ? {
              ...found,
              methods: found.methods.map(({ method, custom_handle }) => ({ method, custom_handle })),
            }
          : null,
        stewardsCanManage,
        today: today(),
      };
    },

    async saveFund(_viewer, groupId, fundId, payload, methods, confirm) {
      const action = fundId ? "save the fund" : "add the fund";
      const canManageGiving = deps.manages(groupId, "giving");
      let fund: Fund | undefined;
      if (fundId) {
        fund = inGroup(groupId, fundId);
        // A recipient's change of their own fund keeps them as its recipient, as the policy requires.
        if (!fund || !mayManage(groupId, fund) || (!canManageGiving && payload.steward_id !== deps.me())) {
          return { ok: false, message: failureMessage(action) };
        }
        Object.assign(fund, payload);
      } else {
        if (!canManageGiving && (!stewardsCanManage || payload.steward_id !== deps.me())) {
          return { ok: false, message: failureMessage(action) };
        }
        serial += 1;
        fund = {
          ...payload,
          id: `91000000-0000-0000-0000-${String(serial).padStart(12, "0")}`,
          group_id: groupId,
          needs_review: false,
          is_active: true,
          methods: [],
        };
        funds.push(fund);
      }
      const saved = fund;
      saved.methods = METHOD_ORDER.flatMap((key, display_order) =>
        methods[key].enabled ? [{ fund_id: saved.id, method: key, custom_handle: methods[key].custom.trim(), display_order }] : [],
      );
      if (confirm) {
        if (!canManageGiving) return { ok: false, message: failureMessage("confirm the fund"), changed: true, id: saved.id };
        saved.needs_review = false;
      }
      return { ok: true, id: saved.id };
    },

    async setFundLive(_viewer, groupId, target, live, day) {
      const fund = inGroup(groupId, target.id);
      if (!fund || !mayManage(groupId, fund)) return { ok: false, message: failureMessage(live ? "reopen the fund" : "retire the fund") };
      if (live) Object.assign(fund, reopenedFund(fund.retire_on, day));
      else fund.is_active = false;
      return { ok: true };
    },

    async deleteFund(_viewer, groupId, fundId) {
      const fund = inGroup(groupId, fundId);
      if (!fund || !mayManage(groupId, fund)) return { ok: false, message: failureMessage("delete the fund") };
      funds.splice(funds.indexOf(fund), 1);
      return { ok: true };
    },
  };
}
