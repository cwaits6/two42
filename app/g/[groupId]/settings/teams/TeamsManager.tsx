"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";
import { Switch } from "@/components/ui/switch";
import {
  Plus,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  Users,
  HandHeart,
  KeyRound,
} from "lucide-react";
import type { MemberGroup, ServingTeamSettings } from "@/lib/types";
import { siteConfig } from "@/lib/config";
import { ServingSettingsDialog } from "@/components/serving/ServingSettingsDialog";
import { TeamChatHelp } from "@/components/messages/TeamChatHelp";
import { TEAM_REQUEST_COPY, requestSettingHelp } from "@/lib/serving/teamRequests";
import { TeamRosterDialog } from "./TeamRosterDialog";
import { DeleteTeamDialog } from "./DeleteTeamDialog";
import { PERMISSION_COPY, teamRosterAccess, type GroupPermission } from "@/lib/groups/permissions";
import { teamGivenPermissions } from "@/lib/groups/permissionSources";
import { TeamPermissionsDialog } from "./TeamPermissionsDialog";
import { IconPicker } from "./IconPicker";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";

interface TeamFormState {
  name: string;
  description: string;
  color: string;
  icon: string;
  is_serving_role: boolean;
  chat_enabled: boolean;
  join_requests_open: boolean;
}

const EMPTY_FORM: TeamFormState = {
  name: "",
  description: "",
  color: siteConfig.colors.primary,
  icon: "users",
  is_serving_role: false,
  chat_enabled: true,
  join_requests_open: false,
};

function fromTeam(t: MemberGroup): TeamFormState {
  return {
    name: t.name,
    description: t.description || "",
    color: t.color || siteConfig.colors.primary,
    icon: t.icon || "users",
    is_serving_role: t.is_serving_role ?? false,
    chat_enabled: t.chat_enabled ?? true,
    join_requests_open: t.join_requests_open ?? false,
  };
}

type TeamSettings = Pick<
  ServingTeamSettings,
  "team_id" | "enabled" | "reminder_days" | "schedule" | "window_weeks" | "date_from" | "date_to" | "extra_weeks" | "send_hour"
>;

function memberCountText(n: number): string {
  return `${n} member${n === 1 ? "" : "s"}`;
}

interface TeamsManagerProps {
  groupId: string;
  groupName: string;
  /**
   * The group's prayer team: only a leader deletes it or changes who is on it here.
   * Undefined when it couldn't be read, so any team might be it.
   */
  prayerTeamId: string | null | undefined;
  isLeader: boolean;
  /** Teams the viewer leads. */
  ledTeamIds: string[];
  /** The church's Messages switch; off, no team chat switch is shown. */
  messagesOn: boolean;
  /** The group's serving settings, shown under its teams. */
  children?: ReactNode;
}

export function TeamsManager({
  groupId,
  groupName,
  prayerTeamId,
  isLeader,
  ledTeamIds,
  messagesOn,
  children,
}: TeamsManagerProps) {
  const [teams, setTeams] = useState<MemberGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<MemberGroup | null>(null);
  const [rosterTeam, setRosterTeam] = useState<MemberGroup | null>(null);
  // What each team gives its members; undefined until read, and when the read
  // failed, so every team is then treated as giving some.
  const [permissionsByTeam, setPermissionsByTeam] = useState<Record<string, GroupPermission[]> | undefined>(undefined);
  const [permissionsTeam, setPermissionsTeam] = useState<MemberGroup | null>(null);
  const givesPermissions = (team: MemberGroup | null) =>
    team === null || permissionsByTeam === undefined ? undefined : (permissionsByTeam[team.id]?.length ?? 0) > 0;
  const leaderOnly = (team: MemberGroup | null) =>
    !isLeader && (prayerTeamId === undefined || team?.id === prayerTeamId || givesPermissions(team) !== false);
  // This page opens only for people with Manage teams.
  const rosterAccess = (team: MemberGroup | null) =>
    team
      ? teamRosterAccess({
          isLeader,
          managesTeams: true,
          isTeamLead: ledTeamIds.includes(team.id),
          isPrayerTeam: prayerTeamId === undefined ? undefined : team.id === prayerTeamId,
          carriesPermissions: givesPermissions(team),
        })
      : null;
  const [deleting, setDeleting] = useState<MemberGroup | null>(null);
  const [form, setForm] = useState<TeamFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [memberCounts, setMemberCounts] = useState<Record<string, number>>({});
  const [settingsByTeam, setSettingsByTeam] = useState<Record<string, TeamSettings>>({});

  const supabase = useMemo(() => createClient(), []);

  // Only the first load shows the loading state: a reload that swapped the
  // page out would unmount the serving settings passed in as children.
  const loadTeams = useCallback(async () => {
    const { data, error } = await supabase
      .from("teams")
      .select("*")
      .eq("group_id", groupId)
      .order("display_order");

    if (error) {
      toast.error(failureMessage("load teams"));
      setLoading(false);
      return;
    }

    const rows = (data || []) as MemberGroup[];
    setTeams(rows);
    const teamIds = rows.map((t) => t.id);

    if (teamIds.length === 0) {
      setMemberCounts({});
      setSettingsByTeam({});
      setPermissionsByTeam({});
      setLoading(false);
      return;
    }

    const [
      { data: counts, error: countsError },
      { data: settings, error: settingsError },
      { data: given, error: givenError },
    ] = await Promise.all([
        fetchAll((from, to) =>
          supabase
            .from("team_members")
            .select("team_id")
            .in("team_id", teamIds)
            .order("team_id")
            .order("profile_id")
            .range(from, to),
        ),
        supabase
          .from("serving_team_settings")
          .select("team_id, enabled, reminder_days, schedule, window_weeks, date_from, date_to, extra_weeks, send_hour")
          .in("team_id", teamIds),
        fetchAll((from, to) =>
          supabase
            .from("team_permissions")
            .select("team_id, permission")
            .eq("group_id", groupId)
            .order("team_id")
            .order("permission")
            .range(from, to),
        ),
      ]);
    if (givenError) {
      toast.error(failureMessage("load team permissions"));
      setPermissionsByTeam(undefined);
    } else {
      const givenMap: Record<string, GroupPermission[]> = {};
      for (const row of given ?? []) givenMap[row.team_id] = [...(givenMap[row.team_id] ?? []), row.permission];
      setPermissionsByTeam(givenMap);
    }
    // Keep the previous counts rather than showing every team as empty, which
    // would also silence the member warning on delete.
    if (countsError) {
      toast.error(failureMessage("load team members"));
      setLoading(false);
      return;
    }
    const countMap: Record<string, number> = {};
    (counts || []).forEach((row: { team_id: string }) => {
      countMap[row.team_id] = (countMap[row.team_id] || 0) + 1;
    });
    setMemberCounts(countMap);

    if (settingsError) {
      toast.error(failureMessage("load serving settings"));
      setLoading(false);
      return;
    }
    const settingsMap: Record<string, TeamSettings> = {};
    ((settings || []) as TeamSettings[]).forEach((row) => {
      settingsMap[row.team_id] = row;
    });
    setSettingsByTeam(settingsMap);

    setLoading(false);
  }, [supabase, groupId]);

  useEffect(() => {
    loadTeams();
  }, [loadTeams]);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDialogOpen(true);
  }

  function openEdit(team: MemberGroup) {
    setEditing(team);
    setForm(fromTeam(team));
    setDialogOpen(true);
  }

  async function handleSave() {
    if (!form.name.trim()) {
      toast.error("Team name is required.");
      return;
    }

    const payload = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      color: form.color || null,
      icon: form.icon || null,
      is_serving_role: form.is_serving_role,
    };

    setSaving(true);
    if (editing) {
      const { data, error } = await supabase
        .from("teams")
        .update(payload)
        .eq("id", editing.id)
        .eq("group_id", groupId)
        .select("id");
      if (error || !data?.length) {
        setSaving(false);
        toast.error(failureMessage("save the team"));
        return;
      }
      // The chat switch is written only by team_chat_set(), which decides who may set it.
      if (messagesOn && form.chat_enabled !== (editing.chat_enabled ?? true)) {
        const { error: chatError } = await supabase.rpc("team_chat_set", {
          _team_id: editing.id,
          _on: form.chat_enabled,
        });
        if (chatError) {
          setSaving(false);
          toast.error(failureMessage("save the team chat setting"));
          loadTeams();
          return;
        }
        // Saved even if the next write fails: a retry compares against what is stored now.
        setEditing({ ...editing, chat_enabled: form.chat_enabled });
      }
      // Written only by team_requests_set(), which decides who may set it.
      if (form.join_requests_open !== (editing.join_requests_open ?? false)) {
        const { error: requestsError } = await supabase.rpc("team_requests_set", {
          _team_id: editing.id,
          _on: form.join_requests_open,
        });
        if (requestsError) {
          setSaving(false);
          toast.error(failureMessage(`change ${TEAM_REQUEST_COPY.setting}`));
          loadTeams();
          return;
        }
      }
      setSaving(false);
      toast.success("Team updated.");
    } else {
      const nextOrder =
        teams.length > 0
          ? Math.max(...teams.map((t) => t.display_order)) + 1
          : 0;
      const { error } = await supabase
        .from("teams")
        .insert({ ...payload, group_id: groupId, display_order: nextOrder });
      setSaving(false);
      if (error) {
        toast.error(failureMessage("add the team"));
        return;
      }
      toast.success("Team added.");
    }

    setDialogOpen(false);
    loadTeams();
  }

  // The delete confirmation takes the edit dialog's place; cancelling returns
  // to the edit dialog with the form untouched.
  function openDelete(team: MemberGroup) {
    setDialogOpen(false);
    setDeleting(team);
  }

  function cancelDelete() {
    setDeleting(null);
    setDialogOpen(true);
  }

  async function handleDelete() {
    if (!deleting) return;
    const { data, error } = await supabase
      .from("teams")
      .delete()
      .eq("id", deleting.id)
      .eq("group_id", groupId)
      .select("id");

    if (error || !data?.length) {
      toast.error(failureMessage("delete the team"));
      return;
    }
    toast.success("Team deleted.");
    setDeleting(null);
    setEditing(null);
    loadTeams();
  }

  async function moveTeam(team: MemberGroup, direction: "up" | "down") {
    const idx = teams.findIndex((t) => t.id === team.id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= teams.length) return;

    const swapTeam = teams[swapIdx];
    const newOrder = team.display_order;
    const swapOrder = swapTeam.display_order;

    const [r1, r2] = await Promise.all([
      supabase
        .from("teams")
        .update({ display_order: swapOrder })
        .eq("id", team.id)
        .eq("group_id", groupId)
        .select("id"),
      supabase
        .from("teams")
        .update({ display_order: newOrder })
        .eq("id", swapTeam.id)
        .eq("group_id", groupId)
        .select("id"),
    ]);

    if (r1.error || r2.error || !r1.data?.length || !r2.data?.length) {
      toast.error(failureMessage("reorder teams"));
      return;
    }
    loadTeams();
  }

  if (loading) {
    return (
      <PageContainer>
        <p className="text-xl text-muted-foreground">Loading…</p>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Teams"
        subtitle={`Greeters, setup and other serving teams in ${groupName}.`}
        actions={
          <Button
            size="lg"
            onClick={openCreate}
          >
            <Plus className="mr-2 h-5 w-5" />
            Add team
          </Button>
        }
      />

      {teams.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center">
            <p className="text-base text-muted-foreground">No teams yet.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {teams.map((team, idx) => (
            <Card
              key={team.id}
              onClick={() => setRosterTeam(team)}
              className="cursor-pointer transition-shadow hover:shadow-md"
            >
              <CardContent className="space-y-4 pt-5 pb-5">
                <div className="flex items-center gap-4">
                  <div
                    className="h-4 w-4 shrink-0 rounded-full"
                    style={{ backgroundColor: team.color || "var(--color-brand-neutral)" }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{team.name}</p>
                      {team.is_serving_role && (
                        <Badge variant="secondary" className="h-8 gap-1 text-base">
                          <HandHeart aria-hidden="true" />
                          Serving role
                        </Badge>
                      )}
                      {team.id === prayerTeamId && (
                        <Badge variant="secondary" className="h-8 text-base">
                          Prayer team
                        </Badge>
                      )}
                    </div>
                    {team.description && (
                      <p className="text-base text-muted-foreground">
                        {team.description}
                      </p>
                    )}
                    <p className="mt-1 flex items-center gap-1 text-base text-muted-foreground">
                      <Users className="h-4 w-4" aria-hidden="true" />
                      {memberCountText(memberCounts[team.id] || 0)}
                    </p>
                    {givesPermissions(team) === true && (
                      <p className="mt-1 flex items-start gap-1 text-base text-muted-foreground">
                        <KeyRound className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>
                          Members get:{" "}
                          {teamGivenPermissions([{ name: team.name, permissions: permissionsByTeam?.[team.id] ?? [] }])
                            .map((permission) => PERMISSION_COPY[permission].name)
                            .join(", ")}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
                <div
                  className="flex flex-wrap items-center gap-2 pl-8"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    variant="outline"
                    disabled={idx === 0}
                    onClick={() => moveTeam(team, "up")}
                    aria-label={`Move ${team.name} up`}
                  >
                    <ArrowUp aria-hidden="true" />
                    Move up
                  </Button>
                  <Button
                    variant="outline"
                    disabled={idx === teams.length - 1}
                    onClick={() => moveTeam(team, "down")}
                    aria-label={`Move ${team.name} down`}
                  >
                    <ArrowDown aria-hidden="true" />
                    Move down
                  </Button>
                  {team.is_serving_role && (
                    <ServingSettingsDialog
                      teamId={team.id}
                      settings={settingsByTeam[team.id] ?? null}
                      // The team's chat switch is in Edit team here, for every team.
                      chatEnabled={null}
                      // So is "People can ask to join".
                      requests={null}
                    />
                  )}
                  <Button
                    variant="outline"
                    onClick={() => setRosterTeam(team)}
                    aria-label={`Members of ${team.name}`}
                  >
                    <Users aria-hidden="true" />
                    Members
                  </Button>
                  {/* Giving a team permissions is a leader's, like giving a person them. */}
                  {isLeader && permissionsByTeam !== undefined && (
                    <Button
                      variant="outline"
                      onClick={() => setPermissionsTeam(team)}
                      aria-label={`Team permissions for ${team.name}`}
                    >
                      <KeyRound aria-hidden="true" />
                      Team permissions
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => openEdit(team)}
                    aria-label={`Edit ${team.name}`}
                  >
                    <Pencil aria-hidden="true" />
                    Edit
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <TeamRosterDialog
        team={rosterTeam}
        groupId={groupId}
        groupName={groupName}
        readOnly={rosterAccess(rosterTeam) === null}
        canChangeLeads={rosterAccess(rosterTeam) === "full"}
        isPrayerTeam={prayerTeamId === undefined ? null : rosterTeam?.id === prayerTeamId}
        givesPermissions={givesPermissions(rosterTeam) ?? null}
        onClose={() => setRosterTeam(null)}
        onCountChange={(teamId, count) =>
          setMemberCounts((prev) => ({ ...prev, [teamId]: count }))
        }
      />

      {permissionsTeam && (
        <TeamPermissionsDialog
          key={permissionsTeam.id}
          groupId={groupId}
          team={permissionsTeam}
          permissions={permissionsByTeam === undefined ? undefined : (permissionsByTeam[permissionsTeam.id] ?? [])}
          onClose={() => setPermissionsTeam(null)}
          onChanged={loadTeams}
        />
      )}

      <DeleteTeamDialog
        team={deleting}
        memberCount={deleting ? memberCounts[deleting.id] || 0 : 0}
        givesPermissions={givesPermissions(deleting)}
        onCancel={cancelDelete}
        onConfirm={handleDelete}
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit team" : "Add team"}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <RequiredLegend />
            <div className="space-y-2">
              <Label htmlFor="t_name" required>Team name</Label>
              <Input
                id="t_name"
                aria-required="true"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Prayer Team"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="t_desc">Description</Label>
              <Textarea
                id="t_desc"
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
                rows={2}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="t_color">Color</Label>
              <div className="flex items-center gap-2">
                <input
                  id="t_color"
                  type="color"
                  value={form.color}
                  onChange={(e) =>
                    setForm({ ...form, color: e.target.value })
                  }
                  className="h-12 w-12 cursor-pointer rounded border border-input"
                />
                <Input
                  value={form.color}
                  onChange={(e) =>
                    setForm({ ...form, color: e.target.value })
                  }
                  placeholder={siteConfig.colors.primary}
                  aria-label="Color hex value"
                  className="w-32 font-mono"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Icon</Label>
              <IconPicker
                value={form.icon}
                onChange={(v) => setForm({ ...form, icon: v })}
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div className="space-y-0.5">
                <Label htmlFor="t_serving">Serving role</Label>
                <p className="text-base text-muted-foreground">
                  Lists this team on the Serving page with a roster everyone
                  can see. Let people sign up from its Team settings once saved.
                </p>
              </div>
              <Switch
                id="t_serving"
                checked={form.is_serving_role}
                onCheckedChange={(v) =>
                  setForm({ ...form, is_serving_role: v })
                }
              />
            </div>

            {messagesOn && editing && (
              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="t_chat">Team chat</Label>
                  <TeamChatHelp id="t_chat_help" />
                </div>
                <Switch
                  id="t_chat"
                  checked={form.chat_enabled}
                  aria-describedby="t_chat_help"
                  onCheckedChange={(v) => setForm({ ...form, chat_enabled: v })}
                />
              </div>
            )}

            {editing && (
              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="t_requests">{TEAM_REQUEST_COPY.setting}</Label>
                  <p id="t_requests_help" className="text-base text-muted-foreground">
                    {requestSettingHelp({
                      // Unread, the team is described by the stricter rule, as its roster is.
                      isPrayerTeam: prayerTeamId === undefined || editing.id === prayerTeamId,
                      givesPermissions: givesPermissions(editing) !== false,
                    })}
                  </p>
                </div>
                <Switch
                  id="t_requests"
                  checked={form.join_requests_open}
                  aria-describedby="t_requests_help"
                  onCheckedChange={(v) => setForm({ ...form, join_requests_open: v })}
                />
              </div>
            )}
          </div>

          <DialogFooter className="flex sm:justify-between">
            {editing && !leaderOnly(editing) && (
              <Button variant="destructive" onClick={() => openDelete(editing)}>
                <Trash2 aria-hidden="true" />
                Delete team
              </Button>
            )}
            <div className="flex gap-2 sm:ml-auto">
              <Button variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? "Saving…" : editing ? "Save changes" : "Add team"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {children}
    </PageContainer>
  );
}
