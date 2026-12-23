"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MemberWithoutAccountFields,
  useFocusFirstInvalid,
  validateWithoutAccountDraft,
  withoutFieldError,
  type WithoutAccountDraft,
  type WithoutAccountErrors,
} from "@/components/directory/roster/MemberWithoutAccountFields";
import type { RosterLabel } from "@/components/directory/useGroupRoster";
import type { GroupRole } from "@/lib/groups/active";

const ROLE_OPTIONS: { value: GroupRole; label: string }[] = [
  { value: "leader", label: "Leader" },
  { value: "member", label: "Member" },
];

export interface EditMemberChanges {
  role: GroupRole;
  addLabelIds: string[];
  removeLabelIds: string[];
  /** Set only for a member without an account, and only when a value changed. */
  details?: WithoutAccountDraft;
}

interface EditMemberDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  personName: string;
  role: GroupRole;
  labels: RosterLabel[];
  appliedLabelIds: ReadonlySet<string>;
  groupName: string;
  orgName: string;
  /** The viewer's own row: the role cannot be changed from here. */
  isSelf: boolean;
  /** Only a leader changes roles; anyone else edits the labels alone. */
  canChangeRole: boolean;
  /**
   * The name, email and phone of a member without an account, which the group
   * edits. Their role is not offered: a leader needs a sign-in.
   */
  withoutAccount?: WithoutAccountDraft;
  /** The member hides their details, so the form shows the name alone; a save leaves the email and phone as they are. */
  detailsHidden?: boolean;
  /**
   * Opens the invite for a member without an account, with the details as
   * saved; absent when the viewer may not send one.
   */
  onInvite?: (saved: WithoutAccountDraft) => void;
  /** Opens the link request for a member without an account; absent unless the viewer leads the group. */
  onLink?: () => void;
  /** Why the viewer cannot invite or link this member, shown in place of those actions. */
  accountActionsBlocked?: string;
  /** Resolves to messages for the name, email and phone fields when those were refused. */
  onSave: (changes: EditMemberChanges) => Promise<WithoutAccountErrors | null | void>;
}

export function EditMemberDialog({
  open,
  onOpenChange,
  personName,
  role,
  labels,
  appliedLabelIds,
  groupName,
  orgName,
  isSelf,
  canChangeRole,
  withoutAccount,
  detailsHidden = false,
  onInvite,
  onLink,
  accountActionsBlocked,
  onSave,
}: EditMemberDialogProps) {
  // Mounted fresh per person (keyed by the caller), so the draft starts
  // from the row once and survives a failed save.
  const [draftRole, setDraftRole] = useState<GroupRole>(role);
  const [draftLabels, setDraftLabels] = useState<ReadonlySet<string>>(appliedLabelIds);
  const [details, setDetails] = useState<WithoutAccountDraft | undefined>(withoutAccount);
  // What the profile holds now: a save that wrote the details but then failed
  // on a label leaves this open, and a retry must compare against what it wrote.
  const [savedDetails, setSavedDetails] = useState<WithoutAccountDraft | undefined>(withoutAccount);
  const [errors, setErrors] = useState<WithoutAccountErrors>({});
  const [saving, setSaving] = useState(false);
  const focusFirstInvalid = useFocusFirstInvalid("edit-without-account");

  function toggleLabel(id: string, checked: boolean) {
    setDraftLabels((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  // Invite and Link start from what is saved, so they wait for any change here
  // to be saved or cancelled rather than drop it.
  const unsaved =
    (details !== undefined &&
      savedDetails !== undefined &&
      (Object.keys(details) as (keyof WithoutAccountDraft)[]).some(
        (field) => details[field].trim() !== savedDetails[field].trim(),
      )) ||
    draftLabels.size !== appliedLabelIds.size ||
    [...draftLabels].some((id) => !appliedLabelIds.has(id));

  async function save() {
    if (details) {
      const found = validateWithoutAccountDraft(details);
      setErrors(found);
      if (Object.keys(found).length > 0) {
        focusFirstInvalid(found);
        return;
      }
    }
    const detailsChanged =
      details !== undefined &&
      savedDetails !== undefined &&
      (Object.keys(details) as (keyof WithoutAccountDraft)[]).some(
        (field) => details[field].trim() !== savedDetails[field].trim(),
      );
    setSaving(true);
    let refused: WithoutAccountErrors | null | void;
    try {
      refused = await onSave({
        role: draftRole,
        addLabelIds: [...draftLabels].filter((id) => !appliedLabelIds.has(id)),
        removeLabelIds: [...appliedLabelIds].filter((id) => !draftLabels.has(id)),
        details: detailsChanged ? details : undefined,
      });
    } finally {
      setSaving(false);
    }
    if (refused) {
      setErrors(refused);
      focusFirstInvalid(refused);
      return;
    }
    if (detailsChanged) setSavedDetails(details);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next || !saving) && onOpenChange(next)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit member</DialogTitle>
          <DialogDescription className="text-base">{personName}</DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-2">
          {details && (
            <MemberWithoutAccountFields
              idPrefix="edit-without-account"
              draft={details}
              errors={errors}
              disabled={saving}
              nameOnly={detailsHidden}
              onChange={(next, field) => {
                setDetails(next);
                setErrors((prev) => withoutFieldError(prev, field));
              }}
            />
          )}

          {details && (onInvite || onLink || accountActionsBlocked) && (
            <section aria-labelledby="member-two42-account" className="space-y-3">
              <h3 id="member-two42-account" className="text-base font-medium">
                two42 account
              </h3>
              {accountActionsBlocked ? (
                <p className="text-base text-muted-foreground">{accountActionsBlocked}</p>
              ) : (
                <>
                  <p className="text-base text-muted-foreground">
                    {onLink
                      ? "Invite them to set up an account, or link them to the account they already have. Either way they keep their groups, teams and serving dates."
                      : "Invite them to set up an account. They keep their groups, teams and serving dates."}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {onInvite && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => onInvite(savedDetails ?? details)}
                        disabled={saving || unsaved}
                      >
                        Invite to two42
                      </Button>
                    )}
                    {onLink && (
                      <Button type="button" variant="outline" onClick={onLink} disabled={saving || unsaved}>
                        Link to account
                      </Button>
                    )}
                  </div>
                  {unsaved && <p className="text-base text-muted-foreground">Save your changes first.</p>}
                </>
              )}
            </section>
          )}

          {canChangeRole && !details && (
            <div className="space-y-2">
              <Label htmlFor="member-role" className="text-base">
                Role
              </Label>
              <Select
                items={ROLE_OPTIONS}
                value={draftRole}
                onValueChange={(v) => setDraftRole(v as GroupRole)}
                disabled={isSelf}
              >
                <SelectTrigger id="member-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLE_OPTIONS.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isSelf && (
                <p className="text-base text-muted-foreground">
                  Another leader can change your role.
                </p>
              )}
            </div>
          )}

          {labels.length > 0 && (
            <fieldset className="space-y-1">
              <legend className="mb-2 text-base font-medium">Labels</legend>
              {labels.map((label) => {
                const id = `member-label-${label.id}`;
                return (
                  <div key={label.id} className="flex min-h-11 items-center gap-3">
                    <Checkbox
                      id={id}
                      checked={draftLabels.has(label.id)}
                      onCheckedChange={(checked) => toggleLabel(label.id, checked)}
                    />
                    <Label htmlFor={id} className="flex-1 cursor-pointer text-base">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: label.color ?? "var(--color-brand-neutral)" }}
                        aria-hidden="true"
                      />
                      {label.name}
                    </Label>
                  </div>
                );
              })}
            </fieldset>
          )}

          <p className="text-base text-muted-foreground">
            {details
              ? `The ${detailsHidden ? "name shows" : "name, email and phone show"} everywhere in ${orgName}. Labels are for ${groupName} only.`
              : `In ${groupName} only. Their ${orgName} profile does not change.`}
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={saving}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
