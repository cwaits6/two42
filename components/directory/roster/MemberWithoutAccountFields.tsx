"use client";

import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { EMAIL } from "@/lib/emailAddress";
import { formatPhoneAsYouType, normalizePhone } from "@/lib/sanitize";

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

/** The messages to show, or an empty object when the draft can be saved. */
export function validateWithoutAccountDraft(draft: WithoutAccountDraft): WithoutAccountErrors {
  const errors: WithoutAccountErrors = {};
  if (!draft.firstName.trim()) errors.firstName = "Enter a first name.";
  if (!draft.lastName.trim()) errors.lastName = "Enter a last name.";
  const email = draft.email.trim();
  if (email && !EMAIL.test(email)) errors.email = "Enter a valid email address.";
  if (draft.phone.trim() && !normalizePhone(draft.phone)) errors.phone = "Enter a valid phone number.";
  return errors;
}

interface MemberWithoutAccountFieldsProps {
  /** Prefixes each control id, so two dialogs never share one. */
  idPrefix: string;
  draft: WithoutAccountDraft;
  errors: WithoutAccountErrors;
  disabled?: boolean;
  onChange: (draft: WithoutAccountDraft) => void;
}

/** Name, email and phone of a member who does not use two42. */
export function MemberWithoutAccountFields({
  idPrefix,
  draft,
  errors,
  disabled,
  onChange,
}: MemberWithoutAccountFieldsProps) {
  const id = (field: keyof WithoutAccountDraft) => `${idPrefix}-${field}`;
  const set = (field: keyof WithoutAccountDraft, value: string) => onChange({ ...draft, [field]: value });

  return (
    <div className="space-y-5">
      <RequiredLegend />
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={id("firstName")} required>
            First name
          </Label>
          <Input
            id={id("firstName")}
            value={draft.firstName}
            onChange={(e) => set("firstName", e.target.value)}
            autoComplete="off"
            maxLength={100}
            required
            disabled={disabled}
            {...invalidFieldProps(id("firstName"), errors.firstName)}
          />
          <FieldError fieldId={id("firstName")} message={errors.firstName} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={id("lastName")} required>
            Last name
          </Label>
          <Input
            id={id("lastName")}
            value={draft.lastName}
            onChange={(e) => set("lastName", e.target.value)}
            autoComplete="off"
            maxLength={100}
            required
            disabled={disabled}
            {...invalidFieldProps(id("lastName"), errors.lastName)}
          />
          <FieldError fieldId={id("lastName")} message={errors.lastName} />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={id("email")}>Email</Label>
        <Input
          id={id("email")}
          type="email"
          value={draft.email}
          onChange={(e) => set("email", e.target.value)}
          autoComplete="off"
          maxLength={254}
          disabled={disabled}
          {...invalidFieldProps(id("email"), errors.email)}
        />
        <FieldError fieldId={id("email")} message={errors.email} />
      </div>
      <div className="space-y-2">
        <Label htmlFor={id("phone")}>Phone</Label>
        <Input
          id={id("phone")}
          type="tel"
          value={draft.phone}
          onChange={(e) => set("phone", formatPhoneAsYouType(e.target.value))}
          autoComplete="off"
          disabled={disabled}
          {...invalidFieldProps(id("phone"), errors.phone)}
        />
        <FieldError fieldId={id("phone")} message={errors.phone} />
      </div>
    </div>
  );
}
