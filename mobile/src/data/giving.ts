import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { fundPaused, fundThroughTag } from "@/shared/givingFunds";
import { resolveFundMethods, type ResolvedMethod } from "@/shared/givingMethods";
import { displayName, initials } from "@/shared/names";
import { dayKey } from "@/shared/zone";

import { ReadError } from "./backend";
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
};

/** `canAdd` is the web's rule for who gets Add fund. */
export type GiveRead = { funds: GiveFund[]; canAdd: boolean };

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

const FUND_COLUMNS = `id, name, description, retire_on, steward_id, steward_role, needs_review,
  steward:profiles!giving_funds_steward_id_fkey(id, first_name, last_name, preferred_name, suffix, avatar_url),
  co_steward:profiles!giving_funds_co_steward_id_fkey(id, first_name, last_name, preferred_name, suffix, avatar_url)`;

const stewardPerson = (p: StewardRow): GiveSteward => ({ name: displayName(p), initials: initials(p), photo: p.avatar_url });

/**
 * The funds a member can give to, in the order read. A fund waiting on a
 * leader, one whose recipient the member can't read, and one with no payment
 * method are left out: the app has no fund editing, so a fund nobody can pay
 * is shown only on the web, to whoever can fix it.
 */
export function giveFunds(rows: FundRow[], methods: FundMethodRow[]): GiveFund[] {
  return rows.flatMap((fund) => {
    if (!fund.steward || fundPaused(fund)) return [];
    const resolved = resolveFundMethods(methods.filter((m) => m.fund_id === fund.id));
    if (resolved.length === 0) return [];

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
      },
    ];
  });
}

/** Whether members may put up their own funds: the church's setting, which is on unless it says otherwise or can't be read. */
async function stewardsCanManage(client: SupabaseClient, viewer: Viewer): Promise<boolean> {
  const { data, error } = await client
    .from("site_settings")
    .select("value")
    .eq("org_id", viewer.orgId)
    .eq("key", "giving_manage_mode")
    .maybeSingle();
  if (error) {
    logWarn("Giving setting read failed", error, { route: ROUTE, step: "site_settings" });
    return true;
  }
  return ((data as { value: string | null } | null)?.value ?? "stewards") === "stewards";
}

/** The group's funds as the signed-in member may read them, with the web's filters and order. */
export async function readGive(
  client: SupabaseClient,
  viewer: Viewer,
  group: Pick<GroupMembership, "groupId" | "permissions">,
  now: Date = new Date(),
): Promise<GiveRead> {
  const today = dayKey(now.toISOString(), viewer.timeZone);
  const [fundRead, membersMayAdd] = await Promise.all([
    client
      .from("giving_funds")
      .select(FUND_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", group.groupId)
      .eq("is_active", true)
      .or(`retire_on.is.null,retire_on.gte.${today}`)
      .order("display_order")
      .order("created_at"),
    stewardsCanManage(client, viewer),
  ]);
  if (fundRead.error || !fundRead.data) {
    throw new ReadError(logError("Funds read failed", fundRead.error, { route: ROUTE, step: "giving_funds" }));
  }
  const rows = fundRead.data as unknown as FundRow[];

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
      throw new ReadError(logError("Fund methods read failed", methodRead.error, { route: ROUTE, step: "giving_fund_methods" }));
    }
    methods = methodRead.data as FundMethodRow[];
  }

  return { funds: giveFunds(rows, methods), canAdd: group.permissions.includes("giving") || membersMayAdd };
}
