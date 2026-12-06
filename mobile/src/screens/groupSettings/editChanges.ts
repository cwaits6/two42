import type { MemberRole } from "@/data/peopleBackend";
import type { WithoutAccountDraft } from "@/shared/memberWithoutAccount";

export type EditMemberChanges = {
  role: MemberRole | null;
  add: string[];
  remove: string[];
  /** Set only for a member without an account, and only when a value changed. */
  details: WithoutAccountDraft | null;
};

/** What Save writes: only what differs from the member as read. */
export function editChanges(input: {
  role: MemberRole;
  draftRole: MemberRole;
  applied: readonly string[];
  draftLabels: ReadonlySet<string>;
  saved: WithoutAccountDraft | null;
  details: WithoutAccountDraft | null;
}): EditMemberChanges {
  const { role, draftRole, applied, draftLabels, saved, details } = input;
  const detailsChanged =
    !!details &&
    !!saved &&
    (Object.keys(details) as (keyof WithoutAccountDraft)[]).some((field) => details[field].trim() !== saved[field].trim());
  return {
    role: draftRole !== role ? draftRole : null,
    add: [...draftLabels].filter((id) => !applied.includes(id)),
    remove: applied.filter((id) => !draftLabels.has(id)),
    details: detailsChanged ? details : null,
  };
}

export function hasChanges(changes: EditMemberChanges): boolean {
  return changes.role !== null || changes.add.length > 0 || changes.remove.length > 0 || changes.details !== null;
}
