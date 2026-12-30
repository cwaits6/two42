import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { fundPaused, fundThroughTag } from "@/shared/givingFunds";
import { METHOD_ORDER, resolveFundMethods, type ResolvedMethod } from "@/shared/givingMethods";
import { displayName, initials } from "@/shared/names";
import { dayKey } from "@/shared/zone";
import type { PartRead } from "@/shared/unreadParts";

import { ReadError, unreadParts } from "./backend";
import { fetchHiddenPeople, fillPerson, hiddenById, type HiddenById } from "./hiddenPeople";
import type { GroupMembership, Viewer } from "./types";

export type PaymentMethodKey = "venmo" | "paypal" | "cashapp" | "zelle" | "wallet";

/** One of the people a fund goes to; `photo` is the stored value from their row. */
export type GiveSteward = { name: string; initials: string; photo: string | null };

/** A fund as Give lists it. */
export type GiveFund = {
  id: string;
  name: string;
  description: string | null;
  /** "Through Jun 20, 2027", for a fund with a last day. */
  tag: string | null;
  stewards: GiveSteward[];
  /** "Linda & Ray Park" */
  stewardNames: string;
  role: string | null;
  methods: ResolvedMethod[];
  /** Whether the viewer may edit it: Edit fund on its card. */
  canManage: boolean;
};

/** A fund members don't see on Give that the viewer may edit: retired, paused, or waiting on a leader. */
export type HiddenFund = {
  id: string;
  name: string;
  steward_id: string | null;
  steward_role: string | null;
  needs_review: boolean;
  is_active: boolean;
  retire_on: string | null;
  /** Null when the recipient isn't one the viewer can read, or there is none. */
  stewardName: string | null;
  /** The fund's payment methods, in the order Give shows them. */
  methods: PaymentMethodKey[];
};

/**
 * `canAdd` is the web's rule for who gets Add fund. `canManageGiving` is the
 * group's Manage giving permission and `stewardsCanManage` the church's setting
 * that lets members run their own funds. `today` is in the church's zone.
 * `hidden` is null when its read failed, which was logged under `hiddenReference`.
 */
export type GiveRead = {
  funds: GiveFund[];
  canAdd: boolean;
  canManageGiving: boolean;
  stewardsCanManage: boolean;
  today: string;
  hidden: HiddenFund[] | null;
  hiddenReference: string | null;
} & PartRead;

/** Whoever holds the group's Manage giving permission; a leader holds every permission. */
export function managesGiving(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("giving");
}

/** The web's rule for who may edit, retire and delete a fund. */
export function canManageFund(
  fund: { steward_id: string | null },
  viewerId: string,
  canManageGiving: boolean,
  stewardsCanManage: boolean,
): boolean {
  return canManageGiving || (stewardsCanManage && fund.steward_id === viewerId);
}

type StewardRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
};

export type FundRow = {
  id: string;
  name: string;
  description: string | null;
  retire_on: string | null;
  steward_id: string | null;
  co_steward_id?: string | null;
  steward_role: string | null;
  needs_review: boolean;
  steward: StewardRow | null;
  co_steward: StewardRow | null;
};

export type FundMethodRow = {
  fund_id: string;
  method: PaymentMethodKey;
  custom_handle: string;
  display_order: number;
};

const ROUTE = "/g/[groupId]/group/give";

const FUND_COLUMNS = `id, name, description, retire_on, steward_id, co_steward_id, steward_role, needs_review,
  steward:profiles!giving_funds_steward_id_fkey(id, first_name, last_name, preferred_name, suffix, avatar_url),
  co_steward:profiles!giving_funds_co_steward_id_fkey(id, first_name, last_name, preferred_name, suffix, avatar_url)`;

const stewardPerson = (p: StewardRow): GiveSteward => ({ name: displayName(p), initials: initials(p), photo: p.avatar_url });

/**
 * The funds a member can give to, in the order read. A fund waiting on a
 * leader and one whose recipient the member can't read are left out, and so
 * is one with no payment method unless the viewer can fix it.
 */
export function giveFunds(
  rows: FundRow[],
  methods: FundMethodRow[],
  canManage: (fund: FundRow) => boolean = () => false,
): GiveFund[] {
  return rows.flatMap((fund) => {
    if (!fund.steward || fundPaused(fund)) return [];
    const manages = canManage(fund);
    const resolved = resolveFundMethods(methods.filter((m) => m.fund_id === fund.id));
    if (resolved.length === 0 && !manages) return [];

    const stewards = [stewardPerson(fund.steward)];
    let stewardNames = stewards[0].name;
    if (fund.co_steward) {
      stewards.push(stewardPerson(fund.co_steward));
      const first = fund.steward.preferred_name?.trim() || fund.steward.first_name?.trim() || stewards[0].name;
      stewardNames = `${first} & ${stewards[1].name}`;
    }

    return [
      {
        id: fund.id,
        name: fund.name,
        description: fund.description,
        tag: fundThroughTag(fund.retire_on),
        stewards,
        stewardNames,
        role: fund.steward_role,
        methods: resolved,
        canManage: manages,
      },
    ];
  });
}

export type HiddenFundRow = Omit<HiddenFund, "stewardName" | "methods"> & {
  steward: Pick<StewardRow, "first_name" | "last_name" | "preferred_name" | "suffix"> | null;
};

/**
 * The web's Hidden from members list: every fund Give leaves out, for whoever
 * manages giving, and otherwise only the funds the viewer receives.
 */
export function hiddenFunds(
  rows: HiddenFundRow[],
  methods: Pick<FundMethodRow, "fund_id" | "method">[],
  shownIds: ReadonlySet<string>,
  viewerId: string,
  canManageGiving: boolean,
): HiddenFund[] {
  return rows
    .filter((f) => !shownIds.has(f.id) && (canManageGiving || f.steward_id === viewerId))
    .map(({ steward, ...fund }) => ({
      ...fund,
      stewardName: steward ? displayName(steward) : null,
      methods: METHOD_ORDER.filter((key) => methods.some((m) => m.fund_id === fund.id && m.method === key)),
    }));
}

/** Whether members may put up their own funds: the church's setting, which is on unless it says otherwise or can't be read. */
export async function readStewardsCanManage(client: SupabaseClient, viewer: Viewer, route: string = ROUTE): Promise<boolean> {
  const { data, error } = await client
    .from("site_settings")
    .select("value")
    .eq("org_id", viewer.orgId)
    .eq("key", "giving_manage_mode")
    .maybeSingle();
  if (error) {
    logWarn("Giving setting read failed", error, { route, step: "site_settings" });
    return true;
  }
  return ((data as { value: string | null } | null)?.value ?? "stewards") === "stewards";
}

/** The group's funds as the signed-in member may read them, with the web's filters and order. */
export async function readGive(
  client: SupabaseClient,
  viewer: Viewer,
  group: Pick<GroupMembership, "groupId" | "isLeader" | "permissions">,
  now: Date = new Date(),
): Promise<GiveRead> {
  const today = dayKey(now.toISOString(), viewer.timeZone);
  const [fundRead, membersMayAdd, hiddenPeople] = await Promise.all([
    client
      .from("giving_funds")
      .select(FUND_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", group.groupId)
      .eq("is_active", true)
      .or(`retire_on.is.null,retire_on.gte.${today}`)
      .order("display_order")
      .order("created_at"),
    readStewardsCanManage(client, viewer),
    fetchHiddenPeople(client),
  ]);
  if (fundRead.error || !fundRead.data) {
    throw new ReadError(logError("Funds read failed", fundRead.error, { route: ROUTE, step: "giving_funds" }), fundRead.error);
  }
  if (hiddenPeople.error) {
    throw new ReadError(logError("Funds read failed", hiddenPeople.error, { route: ROUTE, step: "hidden_group_people" }), hiddenPeople.error);
  }
  const named = hiddenById(hiddenPeople.data);
  const rows = (fundRead.data as unknown as FundRow[]).map((fund) => ({
    ...fund,
    steward: fillPerson(fund.steward, fund.steward_id, named),
    co_steward: fillPerson(fund.co_steward, fund.co_steward_id, named),
  }));

  let methods: FundMethodRow[] = [];
  if (rows.length > 0) {
    const methodRead = await client
      .from("giving_fund_methods")
      .select("fund_id, method, custom_handle, display_order")
      .eq("org_id", viewer.orgId)
      .eq("group_id", group.groupId)
      .in(
        "fund_id",
        rows.map((fund) => fund.id),
      );
    if (methodRead.error || !methodRead.data) {
      throw new ReadError(logError("Fund methods read failed", methodRead.error, { route: ROUTE, step: "giving_fund_methods" }), methodRead.error);
    }
    methods = methodRead.data as FundMethodRow[];
  }

  const canManageGiving = managesGiving(group);
  const funds = giveFunds(rows, methods, (fund) => canManageFund(fund, viewer.userId, canManageGiving, membersMayAdd));
  const canAdd = canManageGiving || membersMayAdd;
  const hidden = canAdd
    ? await readHidden(client, viewer, group.groupId, new Set(funds.map((f) => f.id)), canManageGiving, named)
    : { funds: [], reference: null, unreadParts: undefined };
  return {
    funds,
    canAdd,
    canManageGiving,
    stewardsCanManage: membersMayAdd,
    today,
    hidden: hidden.funds,
    hiddenReference: hidden.reference,
    ...(hidden.unreadParts ? { unreadParts: hidden.unreadParts } : {}),
  };
}

/** Retired and paused funds never reach Give's list, and this is the one way back to them. */
async function readHidden(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  shownIds: ReadonlySet<string>,
  canManageGiving: boolean,
  named: HiddenById,
): Promise<{ funds: HiddenFund[] | null; reference: string | null } & PartRead> {
  const [fundRead, methodRead] = await Promise.all([
    client
      .from("giving_funds")
      .select(
        "id, name, steward_id, steward_role, needs_review, is_active, retire_on, steward:profiles!giving_funds_steward_id_fkey(first_name, last_name, preferred_name, suffix)",
      )
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("is_active", { ascending: false })
      .order("created_at", { ascending: false }),
    client.from("giving_fund_methods").select("fund_id, method").eq("org_id", viewer.orgId).eq("group_id", groupId),
  ]);
  if (fundRead.error || methodRead.error) {
    const reference = logWarn("Hidden funds read failed", fundRead.error ?? methodRead.error, { route: ROUTE, step: "hidden_funds" });
    return { funds: null, reference, ...unreadParts([fundRead.error ?? methodRead.error, "hidden", "hiddenReference"]) };
  }
  const funds = hiddenFunds(
    ((fundRead.data ?? []) as unknown as HiddenFundRow[]).map((fund) => ({
      ...fund,
      steward: fillPerson(fund.steward, fund.steward_id, named),
    })),
    (methodRead.data ?? []) as Pick<FundMethodRow, "fund_id" | "method">[],
    shownIds,
    viewer.userId,
    canManageGiving,
  );
  return { funds, reference: null };
}
