// Copied from app/api/groups/[groupId]/members/without-account/response.ts in the web app; keep the two in step.
export type WithoutAccountField = "firstName" | "lastName" | "email" | "phone";

/**
 * `id` is set once the member is added. A `field` beside it means the member
 * was added but that contact detail was not saved.
 */
export interface AddMemberWithoutAccountResponse {
  id?: string;
  field?: WithoutAccountField;
  error?: string;
}

export const EMAIL_IN_USE = "Someone in this church already uses that email.";
export const CONTACT_NOT_SAVED = "Added, but the email and phone could not be saved.";
