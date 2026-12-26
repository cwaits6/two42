"use client";

import { useEffect, useState } from "react";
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
import { MemberSinceFields } from "@/components/profile/MemberSinceFields";
import {
  leaderHelp,
  MEMBER_SINCE_LABEL,
  memberSinceErrors,
  memberSinceParts,
  memberSinceValue,
  sameMemberSince,
  type MemberSince,
  type MemberSinceErrors,
  type MemberSinceParts,
} from "@/lib/directory/memberSince";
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
  /** Set only when the date changed; null clears it. */
  memberSince?: MemberSince | null;
}

/** What a save was refused for: the name, email and phone fields, and the Member since fields. */
export type EditMemberErrors = WithoutAccountErrors & {
  memberSince?: MemberSinceErrors;
  /** The date was not written and no field is to blame; the form keeps it as a change still to save. */
  memberSinceUnsaved?: true;
};

const SINCE_PREFIX = "edit-member-since-";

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
  /**
   * The person's Member since in this group, for a leader of it. Absent for
   * anyone else, and for a person who hides their details: the field is left
   * out and a save does not touch the date.
   */
  memberSince?: {
    value: MemberSince | null;
    /** Who set or cleared it last, or that two42 filled it in; null for no line. */
    status: string | null;
    /** The church's calendar day, "YYYY-MM-DD". */
    today: string;
    /** Whether `value` is what the group holds now. The field waits for "ready", so a date not read yet is never shown as no date. */
    load: "loading" | "ready" | "failed";
  };
  /** Resolves to messages for the fields a save was refused for. */
  onSave: (changes: EditMemberChanges) => Promise<EditMemberErrors | null | void>;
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
  memberSince,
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
  const [sinceParts, setSinceParts] = useState<MemberSinceParts>(() => memberSinceParts(memberSince?.value ?? null));
  // What the database holds now, for the same reason as the details above.
  const [savedSince, setSavedSince] = useState<MemberSince | null>(memberSince?.value ?? null);
  // The draft starts from the date once it has been read, and only once: a later reload must not replace what was typed.
  const [sinceSeeded, setSinceSeeded] = useState(memberSince?.load === "ready");
  if (memberSince?.load === "ready" && !sinceSeeded) {
    setSinceSeeded(true);
    setSinceParts(memberSinceParts(memberSince.value));
    setSavedSince(memberSince.value);
  }
  const sinceEditable = memberSince !== undefined && sinceSeeded;
  const [sinceErrors, setSinceErrors] = useState<MemberSinceErrors>({});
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

  // An object, so the same field refocuses on a second refusal. Focus waits for
  // the render that enables the field again and ties the message to it.
  const [sinceFocus, setSinceFocus] = useState<{ field: keyof MemberSinceParts } | null>(null);
  useEffect(() => {
    if (sinceFocus) document.getElementById(`${SINCE_PREFIX}${sinceFocus.field}`)?.focus();
  }, [sinceFocus]);
  function focusSince(found: MemberSinceErrors) {
    const field = (Object.keys(found) as (keyof MemberSinceParts)[])[0];
    if (field) setSinceFocus({ field });
  }

  const sinceTyped = memberSince !== undefined && sinceEditable && Object.keys(memberSinceErrors(sinceParts, memberSince.today)).length === 0
    ? memberSinceValue(sinceParts)
    : undefined;
  const sinceUnsaved =
    sinceEditable && (sinceTyped === undefined || !sameMemberSince(sinceTyped, savedSince));

  // Invite and Link start from what is saved, so they wait for any change here
  // to be saved or cancelled rather than drop it.
  const unsaved =
    (details !== undefined &&
      savedDetails !== undefined &&
      (Object.keys(details) as (keyof WithoutAccountDraft)[]).some(
        (field) => details[field].trim() !== savedDetails[field].trim(),
      )) ||
    sinceUnsaved ||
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
    let sinceChange: MemberSince | null | undefined;
    if (memberSince && sinceEditable) {
      const found = memberSinceErrors(sinceParts, memberSince.today);
      setSinceErrors(found);
      if (Object.keys(found).length > 0) {
        focusSince(found);
        return;
      }
      const next = memberSinceValue(sinceParts);
      if (!sameMemberSince(next, savedSince)) sinceChange = next;
    }
    const detailsChanged =
      details !== undefined &&
      savedDetails !== undefined &&
      (Object.keys(details) as (keyof WithoutAccountDraft)[]).some(
        (field) => details[field].trim() !== savedDetails[field].trim(),
      );
    setSaving(true);
    let refused: EditMemberErrors | null | void;
    try {
      refused = await onSave({
        role: draftRole,
        addLabelIds: [...draftLabels].filter((id) => !appliedLabelIds.has(id)),
        removeLabelIds: [...appliedLabelIds].filter((id) => !draftLabels.has(id)),
        details: detailsChanged ? details : undefined,
        memberSince: sinceChange,
      });
    } finally {
      setSaving(false);
    }
    if (refused) {
      const { memberSince: sinceRefused, memberSinceUnsaved, ...fields } = refused;
      setErrors(fields);
      // The details are written before the date, so a date that was refused or failed means they were saved.
      if (sinceRefused) {
        if (detailsChanged) setSavedDetails(details);
        setSinceErrors(sinceRefused);
        focusSince(sinceRefused);
      } else if (memberSinceUnsaved) {
        if (detailsChanged) setSavedDetails(details);
      } else {
        focusFirstInvalid(fields);
      }
      return;
    }
    if (detailsChanged) setSavedDetails(details);
    if (sinceChange !== undefined) setSavedSince(sinceChange);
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

          {memberSince && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-base font-medium">{MEMBER_SINCE_LABEL}</legend>
              {sinceEditable ? (
                <>
                  <MemberSinceFields
                    idPrefix={SINCE_PREFIX}
                    parts={sinceParts}
                    errors={sinceErrors}
                    disabled={saving}
                    onChange={(next) => {
                      setSinceParts(next);
                      setSinceErrors({});
                    }}
                  />
                  <p className="text-base text-muted-foreground">{leaderHelp(groupName)}</p>
                  {memberSince.status && <p className="text-base text-muted-foreground">{memberSince.status}</p>}
                </>
              ) : memberSince.load === "failed" ? (
                <p role="alert" className="text-base text-destructive">
                  Couldn&apos;t load Member since. Close this and try again.
                </p>
              ) : (
                <p className="text-base text-muted-foreground">Loading…</p>
              )}
            </fieldset>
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
