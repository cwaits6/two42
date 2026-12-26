import type { MemberRole } from "@/data/peopleBackend";
import { memberSinceValue, sameMemberSince, type MemberSince, type MemberSinceParts } from "@/shared/memberSince";
import type { WithoutAccountDraft } from "@/shared/memberWithoutAccount";

export type EditMemberChanges = {
  role: MemberRole | null;
  add: string[];
  remove: string[];
  /** Set only for a member without an account, and only when a value changed. */
  details: WithoutAccountDraft | null;
  /** Set only when the date differs from what is saved; a null date clears it. */
  memberSince: { date: MemberSince | null } | null;
  /** The date was typed in but does not make a date yet; Save shows its error. */
  unfinishedDate: boolean;
};

/** What Save writes: only what differs from what is saved. */
export function editChanges(input: {
  role: MemberRole;
  draftRole: MemberRole;
  applied: readonly string[];
  draftLabels: ReadonlySet<string>;
  saved: WithoutAccountDraft | null;
  details: WithoutAccountDraft | null;
  /** Null where the form has no Member since field. */
  since?: { saved: MemberSince | null; parts: MemberSinceParts } | null;
}): EditMemberChanges {
  const { role, draftRole, applied, draftLabels, saved, details, since } = input;
  const date = since ? memberSinceValue(since.parts) : null;
  const detailsChanged =
    !!details &&
    !!saved &&
    (Object.keys(details) as (keyof WithoutAccountDraft)[]).some((field) => details[field].trim() !== saved[field].trim());
  const unfinishedDate = !!since && date === null && Object.values(since.parts).some((part) => part.trim() !== "");
  return {
    role: draftRole !== role ? draftRole : null,
    add: [...draftLabels].filter((id) => !applied.includes(id)),
    remove: applied.filter((id) => !draftLabels.has(id)),
    details: detailsChanged ? details : null,
    memberSince: since && !unfinishedDate && !sameMemberSince(since.saved, date) ? { date } : null,
    unfinishedDate,
  };
}

export function hasChanges(changes: EditMemberChanges): boolean {
  return changes.role !== null || changes.add.length > 0 || changes.remove.length > 0 || changes.details !== null || changes.memberSince !== null || changes.unfinishedDate;
}
