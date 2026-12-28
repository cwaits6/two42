// Copied from lib/members/invite-form.ts in the web app; keep the two in step.
/**
 * Field validation for inviting one person, shared by the form and the
 * route so both report the same message against the same field. Kept free
 * of server imports so the client component can use it.
 */
import { isJoinRelationship, type JoinRelationship } from "@/shared/household";
import { nameFieldError } from "@/shared/nameField";
import { normalizeEmail as sanitizeEmail, titleCaseName } from "@/shared/sanitize";

export interface InvitePersonInput {
  email: string;
  firstName: string;
  lastName: string;
  householdId: string | null;
  /** null with no household, or from an app version that doesn't ask. */
  relationship: JoinRelationship | null;
}

export type InvitePersonField = "email" | "firstName" | "lastName" | "householdId" | "relationship";

export type InvitePersonErrors = Partial<Record<InvitePersonField, string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeEmail(email: string): string {
  return sanitizeEmail(email) ?? "";
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Normalizes untrusted input and reports every invalid field at once. An
 * empty household means none was chosen, and leaves out the relationship. A
 * household with no relationship key at all comes from an app version that
 * doesn't ask for one.
 */
export function validateInvitePerson(raw: unknown): {
  input: InvitePersonInput;
  errors: InvitePersonErrors;
} {
  const body = (raw ?? {}) as Record<string, unknown>;
  const input: InvitePersonInput = {
    email: normalizeEmail(text(body.email)),
    firstName: titleCaseName(text(body.firstName)) ?? "",
    lastName: titleCaseName(text(body.lastName)) ?? "",
    householdId: text(body.householdId) || null,
    relationship: null,
  };

  const errors: InvitePersonErrors = {};
  if (!input.email) {
    errors.email = "Enter an email address.";
  } else if (!EMAIL_PATTERN.test(input.email)) {
    errors.email = "Enter an email address like name@example.com.";
  }
  const firstName = nameFieldError(input.firstName, "first name", true);
  if (firstName) errors.firstName = firstName;
  const lastName = nameFieldError(input.lastName, "last name", true);
  if (lastName) errors.lastName = lastName;
  if (input.householdId && !UUID_PATTERN.test(input.householdId)) {
    errors.householdId = "Choose a household from the list.";
  }
  if (input.householdId && "relationship" in body) {
    if (isJoinRelationship(body.relationship)) input.relationship = body.relationship;
    else errors.relationship = "Choose their relationship.";
  }

  return { input, errors };
}
