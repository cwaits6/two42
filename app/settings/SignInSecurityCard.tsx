"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { normalizeEmail } from "@/lib/sanitize";
import { DeletePasskeysOffer } from "@/components/passkeys/DeletePasskeysOffer";
import { usePasskeysOn } from "@/components/passkeys/usePasskeysOn";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { failureMessage } from "@/lib/errorCopy";
import { Check, Fingerprint, KeyRound, Mail } from "lucide-react";
import { toast } from "sonner";
import { logError } from "@/lib/log";
import { PASSKEY_COPY } from "@/lib/auth/passkeys";
import { signOutOtherSessions } from "@/lib/auth/signOutOtherSessions";
import { passwordResetRedirect } from "@/lib/auth/passwordReset";

/** Auth refuses a second recovery email to one account within this window. */
export const RESET_RESEND_WAIT_MS = 60_000;
export const RESET_SENT = "We've emailed you a link to reset your password.";
export const RESET_TOO_SOON =
  "We just emailed you a link. Check your email, or wait a minute before asking for another.";

type ResetNotice = { kind: "sent" | "wait" | "notSent"; text: string } | null;

interface SignInSecurityCardProps {
  currentEmail: string;
}

type Field = "current-password" | "new-password" | "confirm-password" | "new-email";
type FieldErrors = Partial<Record<Field, string>>;

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  error,
}: {
  id: Field;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  error: string | undefined;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? "text" : "password"}
        aria-required="true"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        className="h-12 pr-24 text-base"
        {...invalidFieldProps(id, error)}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-pressed={show}
        aria-controls={id}
        className="absolute right-0.5 top-1/2 inline-flex min-h-11 min-w-16 -translate-y-1/2 items-center justify-center rounded-md px-3 text-base font-semibold text-brand-primary-text hover:bg-brand-warm"
      >
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}

export function SignInSecurityCard({ currentEmail }: SignInSecurityCardProps) {
  const [panel, setPanel] = useState<"none" | "password" | "email">("none");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  // An object, so a second submit with the same first error still refocuses.
  const [focusTarget, setFocusTarget] = useState<{ id: Field } | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<ResetNotice>(null);
  const [resetSentAt, setResetSentAt] = useState<number | null>(null);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const passkeys = usePasskeysOn();
  const supabase = createClient();

  // Focus waits for the render that ties the message to the field, so a
  // screen reader reads the message when focus lands.
  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget.id)?.focus();
  }, [focusTarget]);

  const togglePanel = (target: "password" | "email") => {
    setErrors({});
    setPanel((p) => (p === target ? "none" : target));
  };

  /** Shows the errors and focuses the first; true when there are none. */
  const accept = (found: FieldErrors) => {
    setErrors(found);
    const first = (Object.keys(found) as Field[])[0];
    if (first) setFocusTarget({ id: first });
    return !first;
  };

  const edit = (field: Field, set: (value: string) => void) => (value: string) => {
    set(value);
    // The confirmation's error depends on the new password too.
    const cleared: Field[] = field === "new-password" ? [field, "confirm-password"] : [field];
    setErrors((prev) => {
      if (!cleared.some((f) => f in prev)) return prev;
      const next = { ...prev };
      for (const f of cleared) delete next[f];
      return next;
    });
  };

  const sendResetLink = async () => {
    if (resetSentAt !== null && Date.now() - resetSentAt < RESET_RESEND_WAIT_MS) {
      setResetNotice({ kind: "wait", text: RESET_TOO_SOON });
      return;
    }
    setResetBusy(true);
    setResetNotice(null);
    // Auth sends the link to the account with this address, so it must be the
    // sign-in address; an admin edit can leave the profile address different.
    const { error } = await supabase.auth.resetPasswordForEmail(currentEmail, {
      redirectTo: passwordResetRedirect(window.location.origin),
    });
    setResetBusy(false);
    if (error?.status === 429) {
      setResetNotice({ kind: "wait", text: RESET_TOO_SOON });
      return;
    }
    if (error) {
      logError("Failed to send the password link", error, { route: "/settings" });
      setResetNotice({
        kind: "notSent",
        text: failureMessage("send the reset link", error.status || "network"),
      });
      return;
    }
    setResetSentAt(Date.now());
    setResetNotice({ kind: "sent", text: RESET_SENT });
  };

  const handlePasswordSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const found: FieldErrors = {};
    if (!currentPassword) found["current-password"] = "Enter your current password.";
    if (newPassword.length < 8) {
      found["new-password"] = "Enter a new password of at least 8 characters.";
    } else if (newPassword !== confirmPassword) {
      found["confirm-password"] = "Type the same new password again.";
    }
    if (!accept(found)) return;

    setBusy(true);
    // Confirm it's really them before changing the password
    const { error: verifyError } = await supabase.auth.signInWithPassword({
      email: currentEmail,
      password: currentPassword,
    });
    if (verifyError) {
      setBusy(false);
      accept({ "current-password": "That isn't your current password. Try again." });
      return;
    }

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      setBusy(false);
      logError("Failed to change the password", error, { route: "/settings" });
      toast.error(failureMessage("change your password"));
      return;
    }

    // The password is changed either way, so a failure here is logged and never shown.
    const others = await signOutOtherSessions(supabase.auth);
    if (others.error) {
      logError("Signing out other sessions after a password change failed", others.error, { route: "/settings" });
    }
    setBusy(false);

    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPanel("none");
    toast.success("Password changed.");
    setPasswordChanged(true);
  };

  const handleEmailChange = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = normalizeEmail(newEmail);
    const input = e.currentTarget.elements.namedItem("new-email") as HTMLInputElement | null;
    if (!email || input?.validity.typeMismatch) {
      accept({ "new-email": "Enter an email address like name@example.com." });
      return;
    }
    if (email === currentEmail.toLowerCase()) {
      accept({ "new-email": "Enter an address other than the one you use now." });
      return;
    }

    setBusy(true);
    const { error } = await supabase.auth.updateUser({ email });
    setBusy(false);

    if (error) {
      logError("Failed to start the email change", error, { route: "/settings" });
      toast.error(failureMessage("start the email change"));
      return;
    }

    setNewEmail("");
    setPanel("none");
    toast.success("Confirmation links sent to both addresses.");
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <h2 className="mb-2 text-2xl">Sign-in and security</h2>
        <p className="mb-5 text-base text-muted-foreground">
          You&apos;re signed in as{" "}
          <strong className="text-foreground">{currentEmail}</strong>
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            onClick={() => togglePanel("password")}
            aria-expanded={panel === "password"}
          >
            <KeyRound className="mr-2 h-5 w-5" aria-hidden="true" />
            Change password
          </Button>
          <Button
            variant="outline"
            onClick={() => togglePanel("email")}
            aria-expanded={panel === "email"}
          >
            <Mail className="mr-2 h-5 w-5" aria-hidden="true" />
            Change email
          </Button>
          {passkeys?.on && (
            // A plain link: that page needs a full page load to be let make a passkey.
            <a href="/settings/passkeys" className={cn(buttonVariants({ variant: "outline" }))}>
              <Fingerprint className="mr-2 h-5 w-5" aria-hidden="true" />
              {PASSKEY_COPY.title}
            </a>
          )}
        </div>
        {passwordChanged && <DeletePasskeysOffer onDone={() => setPasswordChanged(false)} />}

        {panel === "password" && (
          <form
            onSubmit={handlePasswordSave}
            noValidate
            className="mt-6 space-y-5 border-t border-border pt-6"
          >
            <RequiredLegend />
            <div className="space-y-2">
              <Label htmlFor="current-password" className="text-base" required>
                Current password
              </Label>
              <PasswordInput
                id="current-password"
                value={currentPassword}
                onChange={edit("current-password", setCurrentPassword)}
                autoComplete="current-password"
                error={errors["current-password"]}
              />
              <FieldError fieldId="current-password" message={errors["current-password"]} />
              <p className="text-base text-muted-foreground">
                Can&apos;t remember it?{" "}
                <button
                  type="button"
                  onClick={sendResetLink}
                  disabled={resetBusy}
                  className="min-h-11 text-left font-semibold text-brand-primary-text underline underline-offset-2 disabled:opacity-60"
                >
                  {resetBusy ? "Sending…" : "We'll email you a link to reset it."}
                </button>
              </p>
              {resetNotice?.kind === "sent" && (
                <p role="status" className="text-base font-semibold text-foreground">
                  {resetNotice.text}
                </p>
              )}
              {resetNotice?.kind === "wait" && (
                <p role="status" className="text-base text-foreground">
                  {resetNotice.text}
                </p>
              )}
              {resetNotice?.kind === "notSent" && (
                <p role="alert" className="text-base text-destructive">
                  {resetNotice.text}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-password" className="text-base" required>
                New password
              </Label>
              <PasswordInput
                id="new-password"
                value={newPassword}
                onChange={edit("new-password", setNewPassword)}
                autoComplete="new-password"
                error={errors["new-password"]}
              />
              <FieldError fieldId="new-password" message={errors["new-password"]} />
              <p className="text-base text-muted-foreground">
                At least 8 characters. Tip: a short phrase of a few unrelated
                words with a number or symbol is easy to remember and very
                strong.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirm-password" className="text-base" required>
                Type your new password again
              </Label>
              <PasswordInput
                id="confirm-password"
                value={confirmPassword}
                onChange={edit("confirm-password", setConfirmPassword)}
                autoComplete="new-password"
                error={errors["confirm-password"]}
              />
              <FieldError fieldId="confirm-password" message={errors["confirm-password"]} />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={busy}>
                <Check className="mr-2 h-5 w-5" aria-hidden="true" />
                {busy ? "Saving…" : "Save password"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => togglePanel("password")}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}

        {panel === "email" && (
          <form
            onSubmit={handleEmailChange}
            noValidate
            className="mt-6 space-y-5 border-t border-border pt-6"
          >
            <RequiredLegend />
            <div className="space-y-2">
              <Label htmlFor="new-email" className="text-base" required>
                New email address
              </Label>
              <Input
                id="new-email"
                type="email"
                autoComplete="email"
                aria-required="true"
                value={newEmail}
                onChange={(e) => edit("new-email", setNewEmail)(e.target.value)}
                className="h-12 text-base"
                {...invalidFieldProps("new-email", errors["new-email"])}
              />
              <FieldError fieldId="new-email" message={errors["new-email"]} />
              <p className="text-base text-muted-foreground">
                We&apos;ll email a confirmation link to your old and your new
                address. The change happens once you open both.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={busy}>
                <Mail className="mr-2 h-5 w-5" aria-hidden="true" />
                {busy ? "Sending…" : "Send confirmation links"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => togglePanel("email")}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
