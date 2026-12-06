import type { AddMemberWithoutAccountResponse } from "@/app/api/groups/[groupId]/members/without-account/response";
import type {
  WithoutAccountDraft,
  WithoutAccountErrors,
} from "@/components/directory/roster/MemberWithoutAccountFields";

export interface AddWithoutAccountResult {
  /** The new member's profile id, or null when they were not added. */
  id: string | null;
  /** Messages for the fields. They can come with an id when only a contact detail was refused. */
  errors: WithoutAccountErrors | null;
}

/** Adds a member who does not use two42 to a group. */
export async function addMemberWithoutAccount(
  groupId: string,
  draft: WithoutAccountDraft,
): Promise<AddWithoutAccountResult> {
  let response: Response;
  let body: AddMemberWithoutAccountResponse;
  try {
    response = await fetch(`/api/groups/${groupId}/members/without-account`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(draft),
    });
    body = (await response.json()) as AddMemberWithoutAccountResponse;
  } catch {
    return { id: null, errors: { firstName: "Could not add this member." } };
  }
  const id = response.ok && body.id ? body.id : null;
  const message = body.error ?? (id ? null : "Could not add this member.");
  const errors = message ? { [body.field ?? "firstName"]: message } : null;
  return { id, errors };
}
