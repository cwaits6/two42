// Copied from components/directory/roster/MemberWithoutAccountFields.tsx in the web app; keep the two in step.
import { EMAIL } from "./emailAddress";
import { normalizePhone } from "./sanitize";

export interface WithoutAccountDraft {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

export type WithoutAccountErrors = Partial<Record<keyof WithoutAccountDraft, string>>;

export const EMPTY_WITHOUT_ACCOUNT_DRAFT: WithoutAccountDraft = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
};

export function validateWithoutAccountDraft(draft: WithoutAccountDraft): WithoutAccountErrors {
  const errors: WithoutAccountErrors = {};
  if (!draft.firstName.trim()) errors.firstName = "Enter a first name.";
  if (!draft.lastName.trim()) errors.lastName = "Enter a last name.";
  const email = draft.email.trim();
  if (email && !EMAIL.test(email)) errors.email = "Enter a valid email address.";
  if (draft.phone.trim() && !normalizePhone(draft.phone)) errors.phone = "Enter a valid phone number.";
  return errors;
}

export function withoutFieldError(
  errors: WithoutAccountErrors,
  field: keyof WithoutAccountDraft,
): WithoutAccountErrors {
  if (!(field in errors)) return errors;
  const rest = { ...errors };
  delete rest[field];
  return rest;
}
