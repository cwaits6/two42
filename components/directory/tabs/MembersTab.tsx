"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Pencil, Search, Users, X } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { can, isGroupLeader } from "@/lib/groups/permissions";
import { displayName, initials } from "@/lib/names";
import { BackLink } from "@/components/directory/BackLink";
import { DirRow, DirSection, PhoneText } from "@/components/directory/DirRow";
import { DirectoryLoadState } from "@/components/directory/DirectoryLoadState";
import { useDirectory } from "@/components/directory/DirectoryContext";
import { GroupChips } from "@/components/directory/GroupChips";
import { matchesQuery, sortKey } from "@/components/directory/memberSearch";
import { PersonCard } from "@/components/directory/PersonCard";
import { TwoPane, scrollToPanel } from "@/components/directory/TwoPane";
import { EmptyState } from "@/components/states/EmptyState";
import {
  EMPTY_FILTER,
  applyRosterFilter,
  bulkLabelState,
  isEmptyFilter,
  toggleInSet,
  type RosterFilter,
} from "@/components/directory/rosterFilter";
import {
  GENDER_FILTERS,
  applyGenderFilter,
  genderCounts,
  type GenderFilter,
} from "@/components/directory/genderFilter";
import { useGroupRoster } from "@/components/directory/useGroupRoster";
import { AddMemberPanel } from "@/components/directory/roster/AddMemberPanel";
import { AddMemberWithoutAccountDialog } from "@/components/directory/roster/AddMemberWithoutAccountDialog";
import type {
  WithoutAccountDraft,
  WithoutAccountErrors,
} from "@/components/directory/roster/MemberWithoutAccountFields";
import { NoAccountBadge } from "@/components/people/NoAccountBadge";
import { formatPhone } from "@/lib/sanitize";
import { BulkLabelBar } from "@/components/directory/roster/BulkLabelBar";
import {
  EditMemberDialog,
  type EditMemberChanges,
  type EditMemberErrors,
} from "@/components/directory/roster/EditMemberDialog";
import { memberSinceStatus } from "@/lib/directory/memberSince";
import { failureMessage } from "@/lib/errorCopy";
import { InviteToTwo42Dialog } from "@/components/directory/roster/InviteToTwo42Dialog";
import { inviteAfterAdd } from "@/components/directory/roster/addedNotice";
import { LinkToAccountDialog } from "@/components/directory/roster/LinkToAccountDialog";
import { LabelPills } from "@/components/directory/roster/LabelPills";
import { RemoveMemberDialog } from "@/components/directory/roster/RemoveMemberDialog";
import { RosterFilterMenu } from "@/components/directory/roster/RosterFilterMenu";
import type { DirectoryProfile } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import { logError } from "@/lib/log";

// An invite or a link carries every group the member is in, so the database
// lets only a church admin, or someone who manages each of those groups, start one.
const OTHER_GROUPS = "Only a church admin can do this for someone in more than one group.";



// One mode at a time, so Label members leaves Edit members. Edit only shows
// the row controls; RLS on the writes behind them decides who may change a member.
type Mode = "list" | "add" | "select" | "edit";

const NO_LABELS: ReadonlySet<string> = new Set();

function MembersTabInner() {
  const {
    members,
    memberships,
    profileMap,
    familyMap,
    relativesOf,
    scope,
    currentUserId,
    orgName,
    reload,
    contactGroupId,
    groupDates,
    groupDatesStatus,
    reloadGroupDates,
    todayDate,
  } = useDirectory();
  const [query, setQuery] = useState("");
  const [gender, setGender] = useState<GenderFilter>("all");
  const [selectedProfile, setSelected] = useState<DirectoryProfile | null>(null);
  const personParam = useSearchParams().get("person");

  // The roster controls exist only at single-group scope; the scope control
  // can reach it from the org-level directory too.
  const scopedGroupId = scope.kind === "group" ? scope.groupId : null;
  const scopedGroup = memberships.find((g) => g.id === scopedGroupId) ?? null;
  // The members permission adds, removes and labels members; changing roles and
  // removing a leader stay with leaders.
  const canManage = scopedGroup !== null && can(scopedGroup, "members");
  const isLeader = scopedGroup !== null && isGroupLeader(scopedGroup);
  const groupName = scopedGroup?.name ?? "this group";
  const roster = useGroupRoster(scopedGroupId);

  const [filter, setFilter] = useState<RosterFilter>(EMPTY_FILTER);
  const [mode, setMode] = useState<Mode>("list");
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<DirectoryProfile | null>(null);
  const [removing, setRemoving] = useState<DirectoryProfile | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [addingWithoutAccount, setAddingWithoutAccount] = useState(false);
  const [inviting, setInviting] = useState<DirectoryProfile | null>(null);
  const [linking, setLinking] = useState<DirectoryProfile | null>(null);
  // Whether the viewer may invite or link the member being edited; unknown
  // until the database answers, and on a failed read.
  const [convertible, setConvertible] = useState<{ id: string; allowed: boolean } | null>(null);
  const supabase = useMemo(() => createClient(), []);
  // A directory reload unmounts this tab and the open editor with it, so a
  // saved name, email or phone is reloaded only once the editor closes.
  const detailsSaved = useRef(false);

  useEffect(() => {
    if (personParam && profileMap[personParam]) setSelected(profileMap[personParam]);
  }, [personParam, profileMap]);

  const editingWithoutAccountId = editing?.has_login === false ? editing.id : null;
  useEffect(() => {
    if (!editingWithoutAccountId || !scopedGroupId) return;
    let current = true;
    supabase
      .rpc("member_without_account_convertible", { _group_id: scopedGroupId })
      .then(({ data, error }) => {
        if (!current) return;
        if (error) {
          logError("Failed to read who may be invited to two42", error, {
            route: "/g/[groupId]/directory",
            ids: { group: scopedGroupId },
          });
          return;
        }
        setConvertible({ id: editingWithoutAccountId, allowed: (data ?? []).includes(editingWithoutAccountId) });
      });
    return () => {
      current = false;
    };
  }, [supabase, editingWithoutAccountId, scopedGroupId]);
  const editingConvertible = convertible?.id === editingWithoutAccountId ? convertible.allowed : undefined;
  // The reloaded row, so an edit shows in the open panel.
  const selected = selectedProfile ? (profileMap[selectedProfile.id] ?? selectedProfile) : null;

  useEffect(() => {
    setFilter(EMPTY_FILTER);
    setMode("list");
    setChecked(new Set());
  }, [scopedGroupId]);

  // The counts come from the list before the gender filter, so each option's
  // count is the number of people it shows.
  const { sections, counts } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let base = members.filter((m) => !q || matchesQuery(m, q));
    if (scopedGroupId) base = applyRosterFilter(base, filter, roster.index);
    const list = applyGenderFilter(base, gender);
    list.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    const map: Record<string, DirectoryProfile[]> = {};
    for (const m of list) {
      const first = (m.last_name || m.first_name || "#").charAt(0).toUpperCase();
      const letter = /[A-Z]/.test(first) ? first : "#";
      (map[letter] ??= []).push(m);
    }
    return { sections: map, counts: genderCounts(base) };
  }, [members, query, scopedGroupId, filter, roster.index, gender]);
  const letters = Object.keys(sections).sort();

  // Add mode offers everyone the viewer can read who is not already in the
  // group. What RLS shows the leader under the org's directory visibility
  // setting is the whole candidate pool.
  const candidates = useMemo(
    () =>
      Object.values(profileMap)
        .filter((p) => !roster.membershipByProfile.has(p.id))
        .sort((a, b) => sortKey(a).localeCompare(sortKey(b))),
    [profileMap, roster.membershipByProfile],
  );

  // Link to account offers the people with a sign-in the viewer can read.
  const accounts = useMemo(
    () =>
      Object.values(profileMap)
        .filter((p) => p.has_login !== false)
        .sort((x, y) => sortKey(x).localeCompare(sortKey(y)))
        .map((p) => ({ id: p.id, name: displayName(p) })),
    [profileMap],
  );

  function labelsFor(profileId: string) {
    const applied = roster.index.labelsByProfile.get(profileId);
    return applied ? roster.labels.filter((l) => applied.has(l.id)) : [];
  }

  function membershipIdsFor(profileIds: Iterable<string>): string[] {
    const ids: string[] = [];
    for (const id of profileIds) {
      const membership = roster.membershipByProfile.get(id);
      if (membership) ids.push(membership.id);
    }
    return ids;
  }

  function openPerson(profile: DirectoryProfile) {
    setSelected(profile);
    scrollToPanel();
  }

  function leaveMode() {
    setMode("list");
    setChecked(new Set());
  }

  async function addMember(profile: DirectoryProfile) {
    setBusyId(profile.id);
    const error = await roster.addMember(profile.id);
    setBusyId(null);
    if (error) {
      toast.error(error);
      return;
    }
    toast.success(`Added ${displayName(profile)}.`);
    reload();
  }

  async function addWithoutAccount(
    draft: WithoutAccountDraft,
    { invite }: { invite: boolean },
  ): Promise<WithoutAccountErrors | null> {
    const { id, errors } = await roster.addWithoutAccount(draft);
    if (!id || !scopedGroupId) return errors;
    // A refused contact detail is set later under Edit member.
    const notice = await inviteAfterAdd({ groupId: scopedGroupId, profileId: id, draft, refused: errors }, invite);
    if (notice.tone === "warning") toast.warning(notice.message);
    else toast.success(notice.message);
    setAddingWithoutAccount(false);
    reload();
    return null;
  }

  function openEdit(member: DirectoryProfile) {
    // Dates that could not be read are asked for again, so the form is not stuck without them.
    if (groupDatesStatus === "failed") reloadGroupDates();
    setEditing(member);
  }

  async function saveEdit(changes: EditMemberChanges): Promise<EditMemberErrors | null> {
    if (!editing) return null;
    const membership = roster.membershipByProfile.get(editing.id);
    if (!membership) return null;
    if (changes.details) {
      const refused = await roster.editWithoutAccount(editing.id, changes.details, { nameOnly: editing.hidden });
      if (refused) return refused;
      detailsSaved.current = true;
    }
    const errors: string[] = [];
    let sinceUnsaved = false;
    if (changes.memberSince !== undefined) {
      const saved = await roster.setMemberSince(editing.id, changes.memberSince);
      if (saved.ok) reloadGroupDates();
      else if (saved.errors) return { memberSince: saved.errors };
      else {
        sinceUnsaved = true;
        errors.push(failureMessage("save Member since"));
      }
    }
    if (changes.role !== membership.role) {
      const error = await roster.setRole(membership.id, changes.role);
      if (error) errors.push(error);
    }
    for (const labelId of changes.addLabelIds) {
      const error = await roster.applyLabel([membership.id], labelId);
      if (error) errors.push(error);
    }
    for (const labelId of changes.removeLabelIds) {
      const error = await roster.removeLabel([membership.id], labelId);
      if (error) errors.push(error);
    }
    if (errors.length > 0) {
      // A failed write leaves no reload behind it; refresh so a retry diffs
      // against what is actually applied.
      await roster.reload();
      toast.error(errors[0]);
      return sinceUnsaved ? { memberSinceUnsaved: true } : null;
    }
    toast.success("Member updated.");
    closeEdit();
    return null;
  }

  function reloadSavedDetails() {
    if (detailsSaved.current) {
      detailsSaved.current = false;
      reload();
    }
  }

  function closeEdit() {
    setEditing(null);
    reloadSavedDetails();
  }

  async function confirmRemove() {
    if (!removing) return;
    const membership = roster.membershipByProfile.get(removing.id);
    if (!membership) return;
    const error = await roster.removeMember(membership.id);
    if (error) {
      toast.error(error);
      return;
    }
    toast.success(`Removed ${displayName(removing)} from ${groupName}.`);
    if (selected?.id === removing.id) setSelected(null);
    setRemoving(null);
    reload();
  }

  async function bulkApply(labelId: string) {
    const error = await roster.applyLabel(membershipIdsFor(checked), labelId);
    if (error) toast.error(error);
  }

  async function bulkRemove(labelId: string) {
    const error = await roster.removeLabel(membershipIdsFor(checked), labelId);
    if (error) toast.error(error);
  }

  const filtering = gender !== "all" || (scopedGroupId !== null && !isEmptyFilter(filter));

  function clearFilters() {
    setFilter(EMPTY_FILTER);
    setGender("all");
  }
  const emptyMessage =
    memberships.length === 0
      ? "You are not in a group yet."
      : filtering
        ? "No one matches these filters."
        : query
          ? "No members match your search."
          : "No members to show.";

  const toolbar = scopedGroupId && (
    <div className="mb-7 flex flex-wrap items-center gap-3">
      <RosterFilterMenu
        teams={roster.teams}
        labels={roster.labels}
        filter={filter}
        onChange={setFilter}
      />
      {roster.error && (
        <p className="text-base text-muted-foreground">Could not load teams and labels.</p>
      )}
      {canManage && (mode === "list" || mode === "edit") && (
        <div className="ml-auto flex flex-wrap gap-2">
          {roster.labels.length > 0 && (
            <Button variant="outline" onClick={() => setMode("select")}>
              Label members
            </Button>
          )}
          <Button
            variant={mode === "edit" ? "secondary" : "outline"}
            aria-pressed={mode === "edit"}
            onClick={() => setMode(mode === "edit" ? "list" : "edit")}
          >
            <Pencil aria-hidden="true" />
            Edit members
          </Button>
          <Button onClick={() => setMode("add")}>Add member</Button>
        </div>
      )}
    </div>
  );

  const editingMembership = editing ? roster.membershipByProfile.get(editing.id) : undefined;

  if (mode === "add" && scopedGroupId) {
    return (
      <>
        <AddMemberPanel
          groupName={groupName}
          candidates={candidates}
          busyId={busyId}
          onAdd={addMember}
          onAddWithoutAccount={() => setAddingWithoutAccount(true)}
          onDone={leaveMode}
        />
        {addingWithoutAccount && (
          <AddMemberWithoutAccountDialog
            open
            onOpenChange={setAddingWithoutAccount}
            groupName={groupName}
            onAdd={addWithoutAccount}
          />
        )}
      </>
    );
  }

  return (
    <>
      <TwoPane
        above={
          <>
            <div className="relative mb-7">
              <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                placeholder="Search by name"
                aria-label="Search members"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-13 rounded-xl pl-12 text-base"
              />
            </div>
            <Segmented
              label="Gender"
              options={GENDER_FILTERS.map((o) => ({ value: o.value, label: `${o.label} (${counts[o.value]})` }))}
              value={gender}
              onChange={setGender}
              className="mb-7"
            />
            {toolbar}
          </>
        }
        list={
          <>
            {letters.length === 0 ? (
              <EmptyState
                icon={Users}
                message={emptyMessage}
                action={
                  filtering ? (
                    <Button variant="outline" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              letters.map((letter) => (
                <DirSection key={letter} label={letter}>
                  {sections[letter].map((m) => {
                    const name = displayName(m);
                    const selecting = mode === "select";
                    const isSelf = m.id === currentUserId;
                    const managing = canManage && mode === "edit";
                    const removable = isLeader || roster.membershipByProfile.get(m.id)?.role !== "leader";
                    const selfNoteId = `remove-self-${m.id}`;
                    const noAccount = m.has_login === false;
                    const accountBadge = noAccount && !m.hidden;
                    return (
                      <DirRow
                        key={m.id}
                        onClick={selecting ? undefined : () => openPerson(m)}
                        selected={selecting ? undefined : selected?.id === m.id}
                        highlighted={selecting && checked.has(m.id)}
                        avatar={
                          <Avatar className="h-12 w-12">
                            {m.avatar_url && <AvatarImage src={m.avatar_url} alt={name} />}
                            <AvatarFallback className="bg-brand-primary text-white">
                              {initials(m)}
                            </AvatarFallback>
                          </Avatar>
                        }
                        title={name}
                        subtitle={m.phone_mobile ? <PhoneText phone={m.phone_mobile} /> : undefined}
                        below={
                          scopedGroupId ? (
                            <>
                              {accountBadge && (
                                <span className="mb-1.5 block last:mb-0">
                                  <NoAccountBadge />
                                </span>
                              )}
                              <LabelPills labels={labelsFor(m.id)} />
                              {managing && isSelf && (
                                <span id={selfNoteId} className="mt-1 block text-base text-muted-foreground first:mt-0">
                                  {isLeader
                                    ? "Another leader can remove you."
                                    : "A leader, or another member with Manage members, can remove you."}
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              {accountBadge && (
                                <span className="mb-1.5 block last:mb-0">
                                  <NoAccountBadge />
                                </span>
                              )}
                              <GroupChips profileId={m.id} />
                            </>
                          )
                        }
                        leading={
                          selecting ? (
                            <Checkbox
                              checked={checked.has(m.id)}
                              onCheckedChange={() => setChecked(toggleInSet(checked, m.id))}
                              aria-label={name}
                            />
                          ) : undefined
                        }
                        actions={
                          managing ? (
                            <>
                              {/* Without leadership, Edit only applies labels, and sets the details of a member without an account. */}
                              {(isLeader || noAccount || roster.labels.length > 0) && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Edit ${name}`}
                                  onClick={() => openEdit(m)}
                                >
                                  <Pencil aria-hidden="true" />
                                </Button>
                              )}
                              {removable && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Remove ${name} from ${groupName}`}
                                  disabled={isSelf}
                                  aria-describedby={isSelf ? selfNoteId : undefined}
                                  onClick={() => setRemoving(m)}
                                >
                                  <X aria-hidden="true" />
                                </Button>
                              )}
                            </>
                          ) : undefined
                        }
                      />
                    );
                  })}
                </DirSection>
              ))
            )}
            {mode === "select" && (
              <BulkLabelBar
                selectedCount={checked.size}
                labels={roster.labels}
                stateFor={(labelId) => bulkLabelState(checked, labelId, roster.index)}
                onApply={bulkApply}
                onRemove={bulkRemove}
                onDone={leaveMode}
              />
            )}
          </>
        }
        panel={
          selected && mode !== "select" ? (
            <>
              <BackLink onClick={() => setSelected(null)} className="mb-4">
                Back to the list
              </BackLink>
              <PersonCard
                profile={selected}
                viewerId={currentUserId}
                family={selected.family_id ? (familyMap[selected.family_id] ?? null) : null}
                groupId={contactGroupId}
                dates={groupDates[selected.id]}
                relatives={relativesOf(selected.id)}
                relativeOpener={(id) => (profileMap[id] ? () => openPerson(profileMap[id]) : undefined)}
              />
            </>
          ) : null
        }
        placeholder="Choose a person from the list to see their details."
      />

      {editing && editingMembership && (
        <EditMemberDialog
          key={editing.id}
          open
          onOpenChange={(open) => !open && closeEdit()}
          personName={displayName(editing)}
          role={editingMembership.role}
          labels={roster.labels}
          appliedLabelIds={roster.index.labelsByProfile.get(editing.id) ?? NO_LABELS}
          groupName={groupName}
          orgName={orgName}
          isSelf={editing.id === currentUserId}
          canChangeRole={isLeader}
          detailsHidden={editing.hidden}
          withoutAccount={
            editing.has_login === false
              ? {
                  firstName: editing.first_name ?? "",
                  lastName: editing.last_name ?? "",
                  email: editing.email ?? "",
                  phone: formatPhone(editing.phone_mobile),
                }
              : undefined
          }
          onInvite={
            editing.has_login === false && editingConvertible
              ? (saved) => {
                  // The reload a saved detail is owed waits for the invite to close: it would unmount it.
                  // The editor's saved details, not the row it opened with: a save may have changed the email.
                  setInviting({ ...editing, first_name: saved.firstName, last_name: saved.lastName, email: saved.email });
                  setEditing(null);
                }
              : undefined
          }
          accountActionsBlocked={editing.has_login === false && editingConvertible === false ? OTHER_GROUPS : undefined}
          onLink={
            editing.has_login === false && isLeader && editingConvertible
              ? () => {
                  setLinking(editing);
                  setEditing(null);
                }
              : undefined
          }
          memberSince={
            isLeader && !editing.hidden
              ? {
                  value: groupDates[editing.id]?.since ?? null,
                  status: memberSinceStatus(groupDates[editing.id], (id) =>
                    profileMap[id] ? displayName(profileMap[id]) : null,
                  ),
                  today: todayDate,
                  load: groupDatesStatus,
                }
              : undefined
          }
          onSave={saveEdit}
        />
      )}
      {inviting && scopedGroupId && (
        <InviteToTwo42Dialog
          open
          onOpenChange={(open) => {
            if (open) return;
            setInviting(null);
            reloadSavedDetails();
          }}
          groupId={scopedGroupId}
          member={{ id: inviting.id, name: displayName(inviting), email: inviting.email ?? "" }}
          onSent={(email) => {
            toast.success(`Invite sent to ${email}.`);
            setInviting(null);
            detailsSaved.current = false;
            reload();
          }}
        />
      )}
      {linking && scopedGroupId && (
        <LinkToAccountDialog
          open
          onOpenChange={(open) => {
            if (open) return;
            setLinking(null);
            reloadSavedDetails();
          }}
          groupId={scopedGroupId}
          member={{ id: linking.id, name: displayName(linking) }}
          accounts={accounts.filter((a) => a.id !== linking.id)}
          onSent={(account) => {
            toast.success(`Request sent. ${account.name} confirms by email before anything moves.`);
            setLinking(null);
            reloadSavedDetails();
          }}
        />
      )}
      {removing && (
        <RemoveMemberDialog
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          personName={displayName(removing)}
          orgName={orgName}
          onConfirm={confirmRemove}
        />
      )}
    </>
  );
}

export function MembersTab() {
  return (
    <DirectoryLoadState>
      <Suspense fallback={null}>
        <MembersTabInner />
      </Suspense>
    </DirectoryLoadState>
  );
}
