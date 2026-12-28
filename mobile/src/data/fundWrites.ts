import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { reopenedFund, type FundMethodInput } from "@/shared/givingFunds";
import { METHOD_ORDER } from "@/shared/givingMethods";
import { displayName, initials } from "@/shared/names";
import { dayKey } from "@/shared/zone";

import { ReadError, type WriteResult } from "./backend";
import { readStewardsCanManage, type PaymentMethodKey } from "./giving";
import { fetchHiddenPeople, fillPerson, hiddenById, NO_HIDDEN_PEOPLE, type HiddenById } from "./hiddenPeople";
import type { Viewer } from "./types";

/** Someone the fund form may name as a recipient or second person; `photo` is the stored value. */
export type FundMember = { id: string; name: string; initials: string; photo: string | null };

export type EditableFund = {
  id: string;
  name: string;
  description: string | null;
  steward_id: string | null;
  co_steward_id: string | null;
  steward_role: string | null;
  retire_on: string | null;
  needs_review: boolean;
  is_active: boolean;
  methods: { method: PaymentMethodKey; custom_handle: string }[];
};

/**
 * What the fund form opens with: the group's members to choose from, the fund
 * when editing (null when adding, or when the group has no such fund), the
 * church's setting that lets members run their own funds, and today in the
 * church's zone.
 */
export type FundFormRead = { members: FundMember[]; fund: EditableFund | null; stewardsCanManage: boolean; today: string };

/** The fund's own columns, as the form saves them. */
export type FundPayload = {
  name: string;
  description: string | null;
  steward_id: string;
  co_steward_id: string | null;
  steward_role: string | null;
  retire_on: string | null;
};

/**
 * `id` is the fund's, so a new fund whose methods failed opens as Edit fund
 * rather than being added a second time.
 */
export type FundSaved = { ok: true; id: string } | { ok: false; message: string; changed?: true; id?: string };

export type FundWritesBackend = {
  fundForm(viewer: Viewer, groupId: string, fundId: string | null): Promise<FundFormRead>;
  /** Adds the fund, or saves it when `fundId` is given, then its payment methods, then confirms it when asked. */
  saveFund(
    viewer: Viewer,
    groupId: string,
    fundId: string | null,
    payload: FundPayload,
    methods: FundMethodInput,
    confirm: boolean,
  ): Promise<FundSaved>;
  /** Retires the fund, or reopens it, dropping a last day that has passed. */
  setFundLive(viewer: Viewer, groupId: string, fund: Pick<EditableFund, "id" | "retire_on">, live: boolean, today: string): Promise<WriteResult>;
  deleteFund(viewer: Viewer, groupId: string, fundId: string): Promise<WriteResult>;
};

const NEW_ROUTE = "/g/[groupId]/give/new";
const EDIT_ROUTE = "/g/[groupId]/give/[fundId]/edit";

const PARTIAL = "Fund saved, but couldn't save its payment methods. Try again.";

type PickerProfile = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
  role?: string;
  has_login?: boolean;
};

function byLastThenFirstName(a: PickerProfile, b: PickerProfile): number {
  return (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? "");
}

/**
 * The web's picker options: the group's members with an account, whoever is
 * asking. Someone who can't be named and a pending person are left out, since
 * Give drops a fund whose recipient members can't see.
 */
export function fundMembers(
  rows: { profile_id: string; profiles: PickerProfile | null }[],
  hidden: HiddenById = NO_HIDDEN_PEOPLE,
): FundMember[] {
  return rows
    .flatMap((m) => {
      const person = fillPerson(m.profiles, m.profile_id, hidden);
      return person && person.role !== "pending" && person.has_login !== false ? [person] : [];
    })
    .sort(byLastThenFirstName)
    .map((p) => ({ id: p.id, name: displayName(p), initials: initials(p), photo: p.avatar_url }));
}

export async function readFundForm(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  fundId: string | null,
  now: Date = new Date(),
): Promise<FundFormRead> {
  const route = fundId ? EDIT_ROUTE : NEW_ROUTE;
  const [members, fund, methods, setting, hiddenPeople] = await Promise.all([
    client
      .from("group_members")
      .select("profile_id, profiles(id, first_name, last_name, preferred_name, suffix, avatar_url, role, has_login)")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId),
    fundId
      ? client
          .from("giving_funds")
          .select("id, name, description, steward_id, co_steward_id, steward_role, retire_on, needs_review, is_active")
          .eq("org_id", viewer.orgId)
          .eq("group_id", groupId)
          .eq("id", fundId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    fundId
      ? client
          .from("giving_fund_methods")
          .select("method, custom_handle")
          .eq("org_id", viewer.orgId)
          .eq("group_id", groupId)
          .eq("fund_id", fundId)
      : Promise.resolve({ data: [], error: null }),
    readStewardsCanManage(client, viewer, route),
    fetchHiddenPeople(client),
  ]);
  // A partial read must not reach the form: saving prunes every method it doesn't show.
  if (fund.error) throw new ReadError(logError("Fund read failed", fund.error, { route, step: "giving_funds" }), fund.error);
  if (methods.error) throw new ReadError(logError("Fund methods read failed", methods.error, { route, step: "giving_fund_methods" }), methods.error);
  if (members.error) throw new ReadError(logError("Fund form members read failed", members.error, { route, step: "group_members" }), members.error);
  if (hiddenPeople.error) {
    throw new ReadError(logError("Fund form members read failed", hiddenPeople.error, { route, step: "hidden_group_people" }), hiddenPeople.error);
  }
  const row = fund.data as Omit<EditableFund, "methods"> | null;
  return {
    members: fundMembers(
      (members.data ?? []) as unknown as { profile_id: string; profiles: PickerProfile | null }[],
      hiddenById(hiddenPeople.data),
    ),
    fund: row ? { ...row, methods: (methods.data ?? []) as EditableFund["methods"] } : null,
    stewardsCanManage: setting,
    today: dayKey(now.toISOString(), viewer.timeZone),
  };
}

const changedRow = (result: { data: unknown; error: unknown }) =>
  !result.error && Array.isArray(result.data) && result.data.length > 0;

export async function saveFund(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  fundId: string | null,
  payload: FundPayload,
  methods: FundMethodInput,
  confirm: boolean,
): Promise<FundSaved> {
  const route = fundId ? EDIT_ROUTE : NEW_ROUTE;
  const refuse = (what: string, action: string, step: string, error: unknown, after?: { id: string }): FundSaved => {
    logError(what, error, { route, step });
    return after ? { ok: false, message: failureMessage(action), changed: true, id: after.id } : { ok: false, message: failureMessage(action) };
  };
  const action = fundId ? "save the fund" : "add the fund";
  let id = fundId;
  try {
    const columns = { ...payload, updated_at: new Date().toISOString() };
    if (id) {
      const result = await client
        .from("giving_funds")
        .update(columns)
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .eq("id", id)
        .select("id");
      if (!changedRow(result)) return refuse("Fund save failed", action, "giving_funds_update", result.error ?? { code: "no_rows" });
    } else {
      const { data, error } = await client
        .from("giving_funds")
        .insert({ ...columns, group_id: groupId, created_by: viewer.userId })
        .select("id")
        .single();
      if (error || !data) return refuse("Fund add failed", action, "giving_funds_insert", error ?? { code: "no_rows" });
      id = (data as { id: string }).id;
    }
  } catch (error) {
    return refuse(fundId ? "Fund save failed" : "Fund add failed", action, "giving_funds", error);
  }

  // The usable rows go in before the rest are pruned, so a failed write never leaves the fund with no methods.
  const rows = METHOD_ORDER.flatMap((key, i) =>
    methods[key].enabled
      ? [{ fund_id: id, group_id: groupId, method: key, custom_handle: methods[key].custom.trim(), display_order: i }]
      : [],
  );
  const pruned = METHOD_ORDER.filter((key) => !rows.some((r) => r.method === key));
  try {
    const upsert = await client.from("giving_fund_methods").upsert(rows);
    const prune =
      !upsert.error && pruned.length > 0
        ? await client
            .from("giving_fund_methods")
            .delete()
            .eq("org_id", viewer.orgId)
            .eq("fund_id", id)
            .eq("group_id", groupId)
            .in("method", pruned)
        : { error: null };
    if (upsert.error || prune.error) {
      logError("Fund methods save failed", upsert.error ?? prune.error, { route, step: "giving_fund_methods" });
      return { ok: false, message: PARTIAL, changed: true, id };
    }
  } catch (error) {
    logError("Fund methods save failed", error, { route, step: "giving_fund_methods" });
    return { ok: false, message: PARTIAL, changed: true, id };
  }

  // Last, so a fund goes back on Give only with what the leader was shown saved.
  if (confirm) {
    try {
      // A recipient who left since the save pauses the fund again, and that pause must stand.
      const update = client
        .from("giving_funds")
        .update({ needs_review: false, updated_at: new Date().toISOString() })
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .eq("id", id)
        .eq("steward_id", payload.steward_id);
      const result = await (
        payload.co_steward_id ? update.eq("co_steward_id", payload.co_steward_id) : update.is("co_steward_id", null)
      ).select("id");
      if (!changedRow(result)) {
        return refuse("Fund confirm failed", "confirm the fund", "giving_funds_confirm", result.error ?? { code: "no_rows" }, { id });
      }
    } catch (error) {
      return refuse("Fund confirm failed", "confirm the fund", "giving_funds_confirm", error, { id });
    }
  }
  return { ok: true, id };
}

export async function setFundLive(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  fund: Pick<EditableFund, "id" | "retire_on">,
  live: boolean,
  today: string,
): Promise<WriteResult> {
  const action = live ? "reopen the fund" : "retire the fund";
  try {
    const update = client
      .from("giving_funds")
      .update({ ...(live ? reopenedFund(fund.retire_on, today) : { is_active: false }), updated_at: new Date().toISOString() })
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", fund.id);
    // Reopening may clear the last day, so it must still be the one that was read.
    const guarded = !live ? update : fund.retire_on ? update.eq("retire_on", fund.retire_on) : update.is("retire_on", null);
    const result = await guarded.select("id");
    if (!changedRow(result)) {
      logError("Fund live change failed", result.error ?? { code: "no_rows" }, { route: EDIT_ROUTE, step: "giving_funds_live" });
      return { ok: false, message: failureMessage(action) };
    }
    return { ok: true };
  } catch (error) {
    logError("Fund live change failed", error, { route: EDIT_ROUTE, step: "giving_funds_live" });
    return { ok: false, message: failureMessage(action) };
  }
}

export async function deleteFund(client: SupabaseClient, viewer: Viewer, groupId: string, fundId: string): Promise<WriteResult> {
  try {
    const result = await client
      .from("giving_funds")
      .delete()
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", fundId)
      .select("id");
    if (!changedRow(result)) {
      logError("Fund delete failed", result.error ?? { code: "no_rows" }, { route: EDIT_ROUTE, step: "giving_funds_delete" });
      return { ok: false, message: failureMessage("delete the fund") };
    }
    return { ok: true };
  } catch (error) {
    logError("Fund delete failed", error, { route: EDIT_ROUTE, step: "giving_funds_delete" });
    return { ok: false, message: failureMessage("delete the fund") };
  }
}

export function createSupabaseFundWrites(client: SupabaseClient): FundWritesBackend {
  return {
    fundForm: (viewer, groupId, fundId) => readFundForm(client, viewer, groupId, fundId),
    saveFund: (viewer, groupId, fundId, payload, methods, confirm) => saveFund(client, viewer, groupId, fundId, payload, methods, confirm),
    setFundLive: (viewer, groupId, fund, live, today) => setFundLive(client, viewer, groupId, fund, live, today),
    deleteFund: (viewer, groupId, fundId) => deleteFund(client, viewer, groupId, fundId),
  };
}
