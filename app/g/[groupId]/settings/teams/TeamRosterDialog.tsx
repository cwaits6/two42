"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { mintSignedUrls } from "@/lib/storage/upload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";
import { ArrowLeft, Plus, Search, Star, X } from "lucide-react";
import { setGroupMembership } from "@/lib/groups/memberGroups";
import { NoAccountBadge } from "@/components/people/NoAccountBadge";
import { fillProfiles, hiddenById } from "@/lib/people/hiddenPeople";
import { fetchHiddenPeople } from "@/lib/people/hiddenPeopleClient";
import { displayName, initials } from "@/lib/names";
import type { MemberGroup, Profile } from "@/lib/types";
import { logError } from "@/lib/log";

type RosterProfile = Pick<
  Profile,
  "id" | "first_name" | "last_name" | "preferred_name" | "suffix" | "avatar_url"
> & { has_login: boolean };

interface TeamRosterDialogProps {
  team: MemberGroup | null;
  groupId: string;
  groupName: string;
  /** Shows who is on the team without the controls to change it. */
  readOnly?: boolean;
  /** False for a team lead changing only the rows that aren't leads. */
  canChangeLeads?: boolean;
  /** Whether this is the group's prayer team; null when that couldn't be read. */
  isPrayerTeam?: boolean | null;
  /** Whether the team gives its members permissions; null when that couldn't be read. */
  givesPermissions?: boolean | null;
  onClose: () => void;
  /** Called with the new member count whenever the roster changes */
  onCountChange: (teamId: string, count: number) => void;
}

/**
 * Team roster management: the default view shows only who is currently on
 * the team (with remove), and an explicit "Add to team" mode searches the
 * rest of the group. A team lives inside one group, so only the group's
 * members are candidates.
 */
export function TeamRosterDialog({
  team,
  groupId,
  groupName,
  readOnly = false,
  canChangeLeads = true,
  isPrayerTeam = false,
  givesPermissions = false,
  onClose,
  onCountChange,
}: TeamRosterDialogProps) {
  const [profiles, setProfiles] = useState<RosterProfile[]>([]);
  const [assigned, setAssigned] = useState<Set<string>>(new Set());
  const [leaders, setLeaders] = useState<Set<string>>(new Set());
  // Which team the current profiles/assigned belong to — anything else is
  // stale data from a previously opened team and must render as loading.
  const [loadedTeamId, setLoadedTeamId] = useState<string | null>(null);
  const [mode, setMode] = useState<"roster" | "add">("roster");
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const supabase = useMemo(() => createClient(), []);
  const teamId = team?.id;

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;

    async function load(teamId: string) {
      setMode("roster");
      setQuery("");
      setLoadError(false);
      try {
        const [{ data: members, error: mErr }, { data: rows, error: rErr }, { data: hidden, error: hErr }] =
          await Promise.all([
            fetchAll((from, to) =>
              supabase
                .from("group_members")
                .select("profile_id, profiles(id, first_name, last_name, preferred_name, suffix, avatar_url, has_login)")
                .eq("group_id", groupId)
                .order("id")
                .range(from, to)
                .returns<{ profile_id: string; profiles: RosterProfile | null }[]>(),
            ),
            fetchAll((from, to) =>
              supabase
                .from("team_members")
                .select("profile_id, is_leader")
                .eq("team_id", teamId)
                .order("team_id")
                .order("profile_id")
                .range(from, to),
            ),
            fetchHiddenPeople(),
          ]);

        if (cancelled) return;
        if (mErr || rErr || hErr) {
          toast.error(failureMessage("load the roster"));
          setLoadError(true);
          return;
        }
        const memberRows = (rows || []) as { profile_id: string; is_leader: boolean }[];
        // A null embed is someone the viewer can't be told of; skip it.
        const profileRows = fillProfiles(members ?? [], hiddenById(hidden ?? []))
          .map((m) => m.profiles)
          .filter((p): p is RosterProfile => p !== null)
          .sort((a, b) =>
            `${a.last_name ?? ""} ${a.first_name ?? ""}`.localeCompare(
              `${b.last_name ?? ""} ${b.first_name ?? ""}`,
            ),
          );
        // Private buckets: exchange stored avatar URLs for signed
        // URLs before they reach the AvatarImage renders below.
        const signed = await mintSignedUrls(profileRows.map((p) => p.avatar_url));
        if (cancelled) return;
        setProfiles(profileRows.map((p, i) => ({ ...p, avatar_url: signed[i] })));
        setAssigned(new Set(memberRows.map((r) => r.profile_id)));
        setLeaders(
          new Set(memberRows.filter((r) => r.is_leader).map((r) => r.profile_id)),
        );
        setLoadedTeamId(teamId);
      } catch (err) {
        if (cancelled) return;
        logError("TeamRosterDialog load failed", err, { route: "/g/[groupId]/settings/teams" });
        toast.error(failureMessage("load the roster"));
        setLoadError(true);
      }
    }

    load(teamId);
    return () => {
      cancelled = true;
    };
  }, [teamId, groupId, supabase, attempt]);

  const loading = !team || loadedTeamId !== team.id;

  const roster = useMemo(
    () => profiles.filter((p) => assigned.has(p.id)),
    [profiles, assigned],
  );
  // Team rows for someone the viewer can't be told of: counted on the team,
  // but there is no one to list.
  const hiddenCount = useMemo(() => {
    const listed = new Set(profiles.map((p) => p.id));
    let n = 0;
    for (const id of assigned) if (!listed.has(id)) n += 1;
    return n;
  }, [profiles, assigned]);
  const candidates = useMemo(
    () => profiles.filter((p) => !assigned.has(p.id)),
    [profiles, assigned],
  );

  const visible = useMemo(() => {
    const source = mode === "roster" ? roster : candidates;
    if (!query.trim()) return source;
    const q = query.trim().toLowerCase();
    return source.filter((p) =>
      [p.first_name, p.last_name, p.preferred_name, displayName(p)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [mode, roster, candidates, query]);

  async function handleChange(profile: RosterProfile, member: boolean) {
    if (!team) return;
    setBusy(profile.id);

    const errorMessage = await setGroupMembership({ id: profile.id, name: displayName(profile) }, team, member);
    if (errorMessage) {
      toast.error(errorMessage);
      setBusy(null);
      return;
    }

    const next = new Set(assigned);
    if (member) next.add(profile.id);
    else next.delete(profile.id);
    setAssigned(next);
    if (!member && leaders.has(profile.id)) {
      const nextLeaders = new Set(leaders);
      nextLeaders.delete(profile.id);
      setLeaders(nextLeaders);
    }
    onCountChange(team.id, next.size);
    setBusy(null);
  }

  async function handleLeaderChange(profile: RosterProfile, leader: boolean) {
    if (!team) return;
    setBusy(profile.id);

    const { data, error } = await supabase
      .from("team_members")
      .update({ is_leader: leader })
      .eq("profile_id", profile.id)
      .eq("team_id", team.id)
      .select("profile_id");

    if (error || !data?.length) {
      toast.error(failureMessage("change the team lead"));
      setBusy(null);
      return;
    }

    const next = new Set(leaders);
    if (leader) next.add(profile.id);
    else next.delete(profile.id);
    setLeaders(next);
    setBusy(null);
  }

  function switchMode(next: "roster" | "add") {
    setMode(next);
    setQuery("");
  }

  return (
    <Dialog open={!!team} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {mode === "add" && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => switchMode("roster")}
                aria-label="Back to members"
                className="-ml-2 shrink-0"
              >
                <ArrowLeft aria-hidden="true" />
              </Button>
            )}
            {team?.color && (
              <span
                className="inline-block w-3 h-3 rounded-full shrink-0"
                style={{ backgroundColor: team.color }}
              />
            )}
            {mode === "add"
              ? `Add to ${team?.name}`
              : loading
                ? team?.name
                : `${team?.name} — ${assigned.size} member${assigned.size !== 1 ? "s" : ""}`}
          </DialogTitle>
        </DialogHeader>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              type="search"
              placeholder={
                mode === "roster" ? "Search members…" : "Search people to add…"
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-10"
            />
          </div>
          {mode === "roster" && !readOnly && (
            <Button
              onClick={() => switchMode("add")}
              className="shrink-0"
            >
              <Plus aria-hidden="true" />
              Add to team
            </Button>
          )}
        </div>

        {readOnly && givesPermissions === null && (
          <p className="text-base text-muted-foreground shrink-0">
            Couldn&apos;t check whether this team gives permissions. Reload the page to change who is on this team.
          </p>
        )}
        {readOnly && givesPermissions === true && (
          <p className="text-base text-muted-foreground shrink-0">
            Only a leader changes who is on a team that gives permissions.
          </p>
        )}
        {!readOnly && givesPermissions === true && (
          <p className="text-base text-muted-foreground shrink-0">
            People on this team get the permissions it gives while they are on it.
          </p>
        )}
        {readOnly && givesPermissions === false && isPrayerTeam === null && (
          <p className="text-base text-muted-foreground shrink-0">
            Couldn&apos;t check which team is the prayer team. Reload the page to change who is on this team.
          </p>
        )}
        {readOnly && givesPermissions === false && isPrayerTeam === true && (
          <p className="text-base text-muted-foreground shrink-0">
            Only a leader or the team&apos;s lead changes who is on the prayer team.
          </p>
        )}
        {!readOnly && isPrayerTeam === true && (
          <p className="text-base text-muted-foreground shrink-0">
            People on this team read requests shared with the prayer team.
          </p>
        )}

        {!loading && mode === "roster" && hiddenCount > 0 && (
          <p className="text-base text-muted-foreground shrink-0">
            {hiddenCount} on this team {hiddenCount === 1 ? "is" : "are"} not visible to you.
          </p>
        )}

        <div className="overflow-y-auto flex-1 -mx-1 px-1">
          {loading && loadError ? (
            <div className="py-6 text-center">
              <p className="text-base text-muted-foreground">{failureMessage("load the roster")}</p>
              <Button variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </Button>
            </div>
          ) : loading ? (
            <p className="text-base text-muted-foreground py-4 text-center">
              Loading members…
            </p>
          ) : visible.length === 0 ? (
            <p className="text-base text-muted-foreground py-6 text-center">
              {query.trim()
                ? "No one matches your search."
                : mode === "roster"
                  ? "No one on this team yet. Use “Add to team” to build the roster."
                  : `Everyone in ${groupName} is already on this team.`}
            </p>
          ) : (
            <div className="divide-y">
              {visible.map((p) => (
                <div key={p.id} className="flex items-center gap-3 py-2">
                  <Avatar className="h-10 w-10 shrink-0">
                    {p.avatar_url && (
                      <AvatarImage src={p.avatar_url} alt={displayName(p)} />
                    )}
                    <AvatarFallback className="bg-brand-primary text-white">
                      {initials(p)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="flex-1 min-w-0 truncate text-base font-medium">
                    {displayName(p)}
                    {leaders.has(p.id) && (
                      <span className="ml-2 font-medium text-brand-accent-text">
                        Team lead
                      </span>
                    )}
                  </span>
                  {!p.has_login && <NoAccountBadge className="shrink-0" />}
                  {readOnly ? null : mode === "roster" ? (
                    <>
                      {/* A team lead works from the app, so only someone who can sign in is made one. */}
                      {canChangeLeads && (p.has_login || leaders.has(p.id)) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busy === p.id}
                          onClick={() => handleLeaderChange(p, !leaders.has(p.id))}
                          aria-label={
                            leaders.has(p.id)
                              ? `Remove ${displayName(p)} as team lead of ${team?.name}`
                              : `Make ${displayName(p)} team lead of ${team?.name}`
                          }
                          className={
                            leaders.has(p.id)
                              ? "text-brand-accent-text hover:text-muted-foreground"
                              : "text-muted-foreground hover:text-brand-accent-text"
                          }
                        >
                          <Star
                            aria-hidden="true"
                            fill={leaders.has(p.id) ? "currentColor" : "none"}
                          />
                        </Button>
                      )}
                      {(canChangeLeads || !leaders.has(p.id)) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busy === p.id}
                          onClick={() => handleChange(p, false)}
                          aria-label={`Remove ${displayName(p)} from ${team?.name}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <X aria-hidden="true" />
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button
                      variant="outline"
                      disabled={busy === p.id}
                      onClick={() => handleChange(p, true)}
                      aria-label={`Add ${displayName(p)} to ${team?.name}`}
                    >
                      <Plus aria-hidden="true" />
                      Add
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
