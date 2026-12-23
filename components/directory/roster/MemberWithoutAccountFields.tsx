"use client";

import { useEffect, useState } from "react";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { EMAIL } from "@/lib/email/address";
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

/** The messages without the one for a field the person has just edited. */
export function withoutFieldError(
  errors: WithoutAccountErrors,
  field: keyof WithoutAccountDraft,
): WithoutAccountErrors {
  if (!(field in errors)) return errors;
  const rest = { ...errors };
  delete rest[field];
  return rest;
}

const FIELD_ORDER: (keyof WithoutAccountDraft)[] = ["firstName", "lastName", "email", "phone"];

/**
 * Returns a function that moves focus to the first field with a message.
 * It focuses after the next render, because a field disabled while saving
 * cannot take focus until it is enabled again.
 */
export function useFocusFirstInvalid(idPrefix: string) {
  const [asked, setAsked] = useState<WithoutAccountErrors | null>(null);
  useEffect(() => {
    const first = asked && FIELD_ORDER.find((field) => asked[field]);
    if (first) document.getElementById(`${idPrefix}-${first}`)?.focus();
  }, [asked, idPrefix]);
  return setAsked;
}

interface MemberWithoutAccountFieldsProps {
  /** Prefixes each control id, so two dialogs never share one. */
  idPrefix: string;
  draft: WithoutAccountDraft;
  errors: WithoutAccountErrors;
  disabled?: boolean;
  /** Leaves out the email and phone. */
  nameOnly?: boolean;
  onChange: (draft: WithoutAccountDraft, field: keyof WithoutAccountDraft) => void;
}

/** Name, email and phone of a member who does not use two42. */
export function MemberWithoutAccountFields({
  idPrefix,
  draft,
  errors,
  disabled,
  nameOnly,
  onChange,
}: MemberWithoutAccountFieldsProps) {
  const id = (field: keyof WithoutAccountDraft) => `${idPrefix}-${field}`;
  const set = (field: keyof WithoutAccountDraft, value: string) => onChange({ ...draft, [field]: value }, field);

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
      {!nameOnly && (
        <>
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
        </>
      )}
    </div>
  );
}

interface InviteToTwo42CheckboxProps {
  idPrefix: string;
  /** The email as entered. The checkbox shows only once there is one. */
  email: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

/** Whether to send the email that sets up their account once they are added. */
export function InviteToTwo42Checkbox({ idPrefix, email, checked, disabled, onChange }: InviteToTwo42CheckboxProps) {
  if (!email.trim()) return null;
  const id = `${idPrefix}-invite`;
  return (
    <div className="space-y-1">
      <label
        htmlFor={id}
        className="flex min-h-11 cursor-pointer items-center gap-3 py-1 text-base font-medium text-foreground"
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={`${id}-hint`}
          className="size-5 shrink-0 accent-brand-primary"
        />
        Invite them to two42
      </label>
      <p id={`${id}-hint`} className="text-base text-muted-foreground">
        We email them a link to set up their account.
      </p>
    </div>
  );
}
