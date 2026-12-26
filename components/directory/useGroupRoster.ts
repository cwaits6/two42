"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/supabase/fetchAll";
import type { RosterIndex } from "@/components/directory/rosterFilter";
import type { GroupRole } from "@/lib/groups/active";
import { LAST_LEADER, LAST_LEADER_MESSAGE } from "@/lib/groups/lastLeader";
import { logError } from "@/lib/log";
import { normalizePhone } from "@/lib/sanitize";
import type {
  WithoutAccountDraft,
  WithoutAccountErrors,
} from "@/components/directory/roster/MemberWithoutAccountFields";
import { addMemberWithoutAccount } from "@/components/directory/roster/withoutAccountClient";
import { saveMemberSince, type MemberSinceSaved } from "@/components/directory/memberSinceSave";
import type { MemberSince } from "@/lib/directory/memberSince";

export interface RosterMembership {
  id: string;
  profileId: string;
  role: GroupRole;
}
export interface RosterTeam {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
}
export interface RosterLabel {
  id: string;
  name: string;
  color: string | null;
}

type TeamMemberRow = { team_id: string; profile_id: string };
type MemberLabelRow = { group_member_id: string; label_id: string };

export interface GroupRoster {
  memberships: RosterMembership[];
  membershipByProfile: ReadonlyMap<string, RosterMembership>;
  teams: RosterTeam[];
  labels: RosterLabel[];
  index: RosterIndex;
  loading: boolean;
  error: boolean;
  reload: () => Promise<void>;
  /** Each mutation resolves to an error message to show, or null on success. */
  addMember: (profileId: string) => Promise<string | null>;
  /**
   * Adds a member who does not use two42. `added` says whether the person is
   * in the group; `errors` are messages for the fields, and can come with
   * `added` when only a contact detail was refused.
   */
  addWithoutAccount: (
    draft: WithoutAccountDraft,
  ) => Promise<{ added: boolean; id: string | null; errors: WithoutAccountErrors | null }>;
  /** Saves the name, email and phone of a member without an account. */
  editWithoutAccount: (
    profileId: string,
    draft: WithoutAccountDraft,
    /** `nameOnly` for a form that did not show the email and phone: they are neither sent nor changed. */
    opts?: { nameOnly?: boolean },
  ) => Promise<WithoutAccountErrors | null>;
  setRole: (membershipId: string, role: GroupRole) => Promise<string | null>;
  removeMember: (membershipId: string) => Promise<string | null>;
  applyLabel: (membershipIds: string[], labelId: string) => Promise<string | null>;
  removeLabel: (membershipIds: string[], labelId: string) => Promise<string | null>;
  /** Sets, changes or clears (null) a person's Member since in this group; only a leader's save is accepted. */
  setMemberSince: (profileId: string, value: MemberSince | null) => Promise<MemberSinceSaved>;
}

const UNIQUE_VIOLATION = "23505";
const EMAIL_IN_USE = "NA003";
const INVALID_VALUES = "NA004";
// The address is held by an account setup that is under way.
const SETTING_UP = "MA007";

/**
 * One group's roster for the Members tab: memberships, teams, labels and
 * the two applications, plus the leader's writes. Everything runs on the
 * cookie-bound browser client, so RLS is the authority; every chain still
 * names the group, and every filtered write selects the rows it touched,
 * because an UPDATE or DELETE that RLS filters to nothing reports success.
 */
export function useGroupRoster(groupId: string | null): GroupRoster {
  const supabase = useMemo(() => createClient(), []);
  const [memberships, setMemberships] = useState<RosterMembership[]>([]);
  const [teams, setTeams] = useState<RosterTeam[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMemberRow[]>([]);
  const [labels, setLabels] = useState<RosterLabel[]>([]);
  const [memberLabels, setMemberLabels] = useState<MemberLabelRow[]>([]);
  const [loading, setLoading] = useState(groupId !== null);
  const [error, setError] = useState(false);
  const [generation, setGeneration] = useState(0);
  const requested = useRef(0);
  // Each waiter names the generation it asked for: only a load of that
  // generation or a later one may settle it, otherwise an in-flight earlier
  // load finishing before the effect re-runs would resolve it with stale data.
  const waiters = useRef<{ gen: number; resolve: () => void }[]>([]);

  const settleWaiters = useCallback((upTo: number) => {
    const ready = waiters.current.filter((w) => w.gen <= upTo);
    waiters.current = waiters.current.filter((w) => w.gen > upTo);
    for (const { resolve } of ready) resolve();
  }, []);

  useEffect(() => () => settleWaiters(Number.POSITIVE_INFINITY), [settleWaiters]);

  useEffect(() => {
    if (!groupId) {
      setMemberships([]);
      setTeams([]);
      setTeamMembers([]);
      setLabels([]);
      setMemberLabels([]);
      setLoading(false);
      setError(false);
      settleWaiters(generation);
      return;
    }
    let cancelled = false;

    async function load(id: string) {
      const [members, teamRows, teamMemberRows, labelRows, memberLabelRows] = await Promise.all([
        fetchAll((from, to) =>
          supabase
            .from("group_members")
            .select("id, profile_id, role")
            .eq("group_id", id)
            .order("id")
            .range(from, to),
        ),
        fetchAll((from, to) =>
          supabase
            .from("teams")
            .select("id, name, color, icon")
            .eq("group_id", id)
            .order("display_order")
            .order("id")
            .range(from, to),
        ),
        fetchAll((from, to) =>
          supabase
            .from("team_members")
            .select("team_id, profile_id, teams!inner(group_id)")
            .eq("teams.group_id", id)
            .order("team_id")
            .order("profile_id")
            .range(from, to),
        ),
        fetchAll((from, to) =>
          supabase
            .from("group_labels")
            .select("id, name, color")
            .eq("group_id", id)
            .order("name")
            .order("id")
            .range(from, to),
        ),
        fetchAll((from, to) =>
          supabase
            .from("group_member_labels")
            .select("group_member_id, label_id")
            .eq("group_id", id)
            .order("group_member_id")
            .order("label_id")
            .range(from, to),
        ),
      ]);
      if (cancelled) return;

      const failed = (
        [
          ["group_members", members.error],
          ["teams", teamRows.error],
          ["team_members", teamMemberRows.error],
          ["group_labels", labelRows.error],
          ["group_member_labels", memberLabelRows.error],
        ] as const
      ).find(([, err]) => err);
      if (failed) {
        const [source, err] = failed;
        logError("group roster load error", err, { step: source });
        setError(true);
        setLoading(false);
        return;
      }

      setMemberships(
        (members.data ?? []).map((m) => ({
          id: m.id,
          profileId: m.profile_id,
          role: m.role as GroupRole,
        })),
      );
      setTeams(teamRows.data ?? []);
      setTeamMembers(
        (teamMemberRows.data ?? []).map((r) => ({ team_id: r.team_id, profile_id: r.profile_id })),
      );
      setLabels(labelRows.data ?? []);
      setMemberLabels(memberLabelRows.data ?? []);
      setError(false);
      setLoading(false);
    }

    setLoading(true);
    load(groupId).finally(() => {
      if (!cancelled) settleWaiters(generation);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, groupId, generation, settleWaiters]);

  // Resolves once the refetch this call triggers has been applied, so a
  // caller can keep its busy state up until the roster is current.
  const reload = useCallback(
    () =>
      new Promise<void>((resolve) => {
        const gen = ++requested.current;
        waiters.current.push({ gen, resolve });
        setGeneration(gen);
      }),
    [],
  );

  const membershipByProfile = useMemo(
    () => new Map(memberships.map((m) => [m.profileId, m])),
    [memberships],
  );

  const index = useMemo<RosterIndex>(() => {
    const teamsByProfile = new Map<string, Set<string>>();
    for (const row of teamMembers) {
      let set = teamsByProfile.get(row.profile_id);
      if (!set) teamsByProfile.set(row.profile_id, (set = new Set()));
      set.add(row.team_id);
    }
    const profileByMembership = new Map(memberships.map((m) => [m.id, m.profileId]));
    const labelsByProfile = new Map<string, Set<string>>();
    for (const row of memberLabels) {
      const profileId = profileByMembership.get(row.group_member_id);
      if (!profileId) continue;
      let set = labelsByProfile.get(profileId);
      if (!set) labelsByProfile.set(profileId, (set = new Set()));
      set.add(row.label_id);
    }
    return { teamsByProfile, labelsByProfile };
  }, [teamMembers, memberLabels, memberships]);

  const userId = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user?.id ?? null;
  }, [supabase]);

  const addMember = useCallback(
    async (profileId: string) => {
      if (!groupId) return "No group is selected.";
      const { error } = await supabase
        .from("group_members")
        .insert({ group_id: groupId, profile_id: profileId, role: "member", added_by: await userId() });
      if (error) return error.code === UNIQUE_VIOLATION ? "Already in this group." : "Could not add this member.";
      await reload();
      return null;
    },
    [supabase, groupId, userId, reload],
  );

  const addWithoutAccount = useCallback(
    async (draft: WithoutAccountDraft) => {
      if (!groupId) return { added: false, id: null, errors: { firstName: "No group is selected." } };
      const { id, errors } = await addMemberWithoutAccount(groupId, draft);
      const added = id !== null;
      if (added) await reload();
      return { added, id, errors };
    },
    [groupId, reload],
  );

  const editWithoutAccount = useCallback(
    async (
      profileId: string,
      draft: WithoutAccountDraft,
      { nameOnly = false }: { nameOnly?: boolean } = {},
    ): Promise<WithoutAccountErrors | null> => {
      if (!groupId) return { firstName: "No group is selected." };
      const name = {
        _group_id: groupId,
        _profile_id: profileId,
        _first_name: draft.firstName.trim(),
        _last_name: draft.lastName.trim(),
      };
      const { error } = nameOnly
        ? await supabase.rpc("group_member_without_account_rename", name)
        : await supabase.rpc("group_member_without_account_update", {
            ...name,
            _email: draft.email.trim(),
            _phone: normalizePhone(draft.phone) ?? "",
          });
      if (!error) return null;
      if (error.code === EMAIL_IN_USE) return { email: "Someone in this church already uses that email." };
      if (error.code === INVALID_VALUES) return { firstName: "Check the name and email, then try again." };
      if (error.code === SETTING_UP) {
        return { email: "They're setting up their account right now. Try again in a few minutes." };
      }
      return { firstName: "Could not save this member." };
    },
    [supabase, groupId],
  );

  const setRole = useCallback(
    async (membershipId: string, role: GroupRole) => {
      if (!groupId) return "No group is selected.";
      const { data, error } = await supabase
        .from("group_members")
        .update({ role })
        .eq("id", membershipId)
        .eq("group_id", groupId)
        .select("id");
      if (error?.code === LAST_LEADER) return LAST_LEADER_MESSAGE;
      if (error || !data?.length) return "Could not change the role.";
      await reload();
      return null;
    },
    [supabase, groupId, reload],
  );

  const removeMember = useCallback(
    async (membershipId: string) => {
      if (!groupId) return "No group is selected.";
      const { data, error } = await supabase
        .from("group_members")
        .delete()
        .eq("id", membershipId)
        .eq("group_id", groupId)
        .select("id");
      if (error?.code === LAST_LEADER) return LAST_LEADER_MESSAGE;
      if (error || !data?.length) return "Could not remove this member.";
      await reload();
      return null;
    },
    [supabase, groupId, reload],
  );

  const applyLabel = useCallback(
    async (membershipIds: string[], labelId: string) => {
      if (!groupId) return "No group is selected.";
      if (membershipIds.length === 0) return null;
      const appliedBy = await userId();
      const { error } = await supabase.from("group_member_labels").upsert(
        membershipIds.map((id) => ({
          group_id: groupId,
          group_member_id: id,
          label_id: labelId,
          applied_by: appliedBy,
        })),
        { onConflict: "group_member_id,label_id", ignoreDuplicates: true },
      );
      if (error) return "Could not apply the label.";
      await reload();
      return null;
    },
    [supabase, groupId, userId, reload],
  );

  const removeLabel = useCallback(
    async (membershipIds: string[], labelId: string) => {
      if (!groupId) return "No group is selected.";
      if (membershipIds.length === 0) return null;
      const { data, error } = await supabase
        .from("group_member_labels")
        .delete()
        .eq("group_id", groupId)
        .eq("label_id", labelId)
        .in("group_member_id", membershipIds)
        .select("group_member_id");
      if (error || !data?.length) return "Could not remove the label.";
      await reload();
      return null;
    },
    [supabase, groupId, reload],
  );

  const setMemberSince = useCallback(
    async (profileId: string, value: MemberSince | null): Promise<MemberSinceSaved> => {
      if (!groupId) return { ok: false, errors: null };
      return saveMemberSince(supabase, groupId, profileId, value);
    },
    [supabase, groupId],
  );

  return {
    memberships,
    membershipByProfile,
    teams,
    labels,
    index,
    loading,
    error,
    reload,
    addMember,
    addWithoutAccount,
    editWithoutAccount,
    setRole,
    removeMember,
    applyLabel,
    removeLabel,
    setMemberSince,
  };
}
