"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { JOIN_RELATIONSHIPS } from "@/lib/household";
import {
  validateInvitePerson,
  type InvitePersonErrors,
  type InvitePersonField,
} from "@/lib/members/invite-form";
import { titleCaseName } from "@/lib/sanitize";

interface HouseholdOption {
  value: string;
  label: string;
}

const FIELD_IDS: Record<InvitePersonField, string> = {
  email: "invite-email",
  firstName: "invite-first-name",
  lastName: "invite-last-name",
  householdId: "invite-household",
  relationship: "invite-relationship",
};

function focusFirstInvalid(found: InvitePersonErrors) {
  const first = (Object.keys(FIELD_IDS) as InvitePersonField[]).find((field) => found[field]);
  if (first) document.getElementById(FIELD_IDS[first])?.focus();
}

const NO_HOUSEHOLD = "none";
const EMPTY_FORM = { email: "", firstName: "", lastName: "", householdId: NO_HOUSEHOLD, relationship: "" };

export function InvitePersonForm({
  households,
}: {
  /** null when the household list failed to load. */
  households: HouseholdOption[] | null;
}) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<InvitePersonErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const householdItems = [
    { value: NO_HOUSEHOLD, label: "No household" },
    ...(households ?? []),
  ];

  function update(field: InvitePersonField, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    setSentTo(null);

    const { input, errors: found } = validateInvitePerson({
      ...form,
      householdId: form.householdId === NO_HOUSEHOLD ? "" : form.householdId,
    });
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstInvalid(found);
      return;
    }

    setSending(true);
    try {
      const res = await fetch("/api/admin/members/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSentTo(input.email);
        setForm(EMPTY_FORM);
        return;
      }
      if (data.fieldErrors) {
        setErrors(data.fieldErrors);
        focusFirstInvalid(data.fieldErrors);
      } else {
        setFormError("Couldn't send the invite. Try again.");
      }
    } catch {
      setFormError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      {sentTo && (
        <p
          role="status"
          className="flex items-start gap-3 rounded-lg border border-brand-primary/20 bg-brand-bg-light p-4 text-lg text-brand-primary-text"
        >
          <CheckCircle2 className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
          Invite sent to {sentTo}.
        </p>
      )}

      <RequiredLegend />
      <TextField
        id="invite-email"
        label="Email"
        type="email"
        autoComplete="off"
        value={form.email}
        error={errors.email}
        onChange={(v) => update("email", v)}
      />
      <TextField
        id="invite-first-name"
        label="First name"
        autoComplete="off"
        value={form.firstName}
        error={errors.firstName}
        onChange={(v) => update("firstName", v)}
        onBlur={(v) => setForm((prev) => ({ ...prev, firstName: titleCaseName(v) ?? "" }))}
      />
      <TextField
        id="invite-last-name"
        label="Last name"
        autoComplete="off"
        value={form.lastName}
        error={errors.lastName}
        onChange={(v) => update("lastName", v)}
        onBlur={(v) => setForm((prev) => ({ ...prev, lastName: titleCaseName(v) ?? "" }))}
      />

      <div className="space-y-2">
        <Label htmlFor="invite-household" className="text-lg">
          Household
        </Label>
        <Select
          items={householdItems}
          value={form.householdId}
          onValueChange={(v) => {
            update("householdId", v ?? NO_HOUSEHOLD);
            if (!v || v === NO_HOUSEHOLD) update("relationship", "");
          }}
          disabled={households === null}
        >
          <SelectTrigger
            id="invite-household"
            className="h-12 w-full text-base"
            {...invalidFieldProps("invite-household", errors.householdId)}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {householdItems.map((h) => (
              <SelectItem key={h.value} value={h.value}>
                {h.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {households === null && (
          <p className="text-base text-muted-foreground">
            Couldn&apos;t load households. You can still send the invite and add a
            household later.
          </p>
        )}
        <FieldError fieldId="invite-household" message={errors.householdId} />
      </div>

      {form.householdId !== NO_HOUSEHOLD && (
        <div className="space-y-2">
          <Label htmlFor="invite-relationship" className="text-lg" required>
            Relationship
          </Label>
          <Select
            items={JOIN_RELATIONSHIPS}
            value={form.relationship || null}
            onValueChange={(v) => update("relationship", v ?? "")}
          >
            <SelectTrigger
              id="invite-relationship"
              className="h-12 w-full text-base"
              aria-required="true"
              {...invalidFieldProps("invite-relationship", errors.relationship, "invite-relationship-help")}
            >
              <SelectValue placeholder="Choose a relationship" />
            </SelectTrigger>
            <SelectContent>
              {JOIN_RELATIONSHIPS.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p id="invite-relationship-help" className="text-base text-muted-foreground">
            Choose Child for someone who lives with their parents, whatever their age.
          </p>
          <FieldError fieldId="invite-relationship" message={errors.relationship} />
        </div>
      )}

      {formError && (
        <p role="alert" className="text-lg text-destructive">
          {formError}
        </p>
      )}

      <Button type="submit" size="lg" className="text-lg" disabled={sending}>
        {sending ? "Sending…" : "Send invite"}
      </Button>
    </form>
  );
}

function TextField({
  id,
  label,
  value,
  error,
  onChange,
  onBlur,
  type = "text",
  autoComplete,
}: {
  id: string;
  label: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  onBlur?: (value: string) => void;
  type?: string;
  autoComplete?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-lg" required>
        {label}
      </Label>
      <Input
        id={id}
        type={type}
        aria-required="true"
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur ? (e) => onBlur(e.target.value) : undefined}
        {...invalidFieldProps(id, error)}
        className="text-lg"
      />
      <FieldError fieldId={id} message={error} />
    </div>
  );
}
