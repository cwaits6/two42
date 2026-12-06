import { sendMemberInvite } from "@/components/directory/roster/memberInvite";
import type {
  WithoutAccountDraft,
  WithoutAccountErrors,
} from "@/components/directory/roster/MemberWithoutAccountFields";

export interface AddedNotice {
  tone: "success" | "warning";
  message: string;
}

/**
 * Sends the invite for a member without an account who was just added, when
 * it was asked for, and says how the add went. A refused contact detail
 * means the email was not saved, so no invite goes out.
 */
export async function inviteAfterAdd(
  added: { groupId: string; profileId: string; draft: WithoutAccountDraft; refused: WithoutAccountErrors | null },
  invite: boolean,
  send: typeof sendMemberInvite = sendMemberInvite,
): Promise<AddedNotice> {
  const name = `${added.draft.firstName.trim()} ${added.draft.lastName.trim()}`;
  const refusal = added.refused && Object.values(added.refused)[0];
  if (refusal) return { tone: "warning", message: `Added ${name}. ${refusal}` };
  const email = added.draft.email.trim();
  if (!invite || !email) return { tone: "success", message: `Added ${name}.` };
  const result = await send(added.groupId, added.profileId, email);
  if (result.sent) return { tone: "success", message: `Added ${name}. We emailed them an invite to two42.` };
  return { tone: "warning", message: `Added ${name}, but the invite wasn't sent. ${result.error}` };
}
