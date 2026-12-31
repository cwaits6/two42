"use client";

import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { RequiredLegend } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { failureMessage } from "@/lib/errorCopy";
import { logError } from "@/lib/log";
import { signOutOtherSessions } from "@/lib/auth/signOutOtherSessions";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { DeletePasskeysOffer } from "@/components/passkeys/DeletePasskeysOffer";
import { AuthShell } from "../_components/AuthShell";
import { AuthFormLoading } from "../_components/AuthFormLoading";
import { fieldValue } from "../_components/fieldValue";
import { NewPasswordFields } from "../_components/NewPasswordFields";
import {
  PASSWORD_AUTH_ERRORS,
  passwordFieldErrors,
  type PasswordFieldErrors,
} from "../_components/passwordRules";
import { useFieldFocus } from "../_components/useFieldFocus";

const TITLE = "Choose a new password";

export function UpdatePasswordForm() {
  const [loading, setLoading] = useState(false);
  const [changed, setChanged] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [errors, setErrors] = useState<PasswordFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const focusField = useFieldFocus();
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  useEffect(() => {
    async function checkSession() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        // In full, since only a page loaded there may use a passkey.
        window.location.replace("/login");
        return;
      }
      setCheckingSession(false);
    }
    checkSession();
  }, [supabase]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    const password = fieldValue(e.currentTarget, "password");
    const found = passwordFieldErrors(password, fieldValue(e.currentTarget, "confirmPassword"));
    setErrors(found);
    const firstInvalid = Object.keys(found)[0];
    if (firstInvalid) {
      focusField(firstInvalid);
      return;
    }

    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setLoading(false);
      setFormError(
        PASSWORD_AUTH_ERRORS[error.code ?? ""] ??
          failureMessage("change your password", error.status),
      );
      return;
    }

    // The password is changed either way, so a failure here is logged and never shown.
    const others = await signOutOtherSessions(supabase.auth);
    if (others.error) {
      logError("Signing out other sessions after a password change failed", others.error, { route: "/update-password" });
    }

    toast.success("Password changed.");
    setChanged(true);
  };

  const goHome = () => {
    router.replace("/dashboard");
    router.refresh();
  };

  if (checkingSession) {
    return (
      <AuthShell title={TITLE}>
        <AuthFormLoading thing="your reset link" />
      </AuthShell>
    );
  }

  return (
    <AuthShell title={TITLE} kicker="Pick something you'll remember.">
      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        <RequiredLegend />
        <NewPasswordFields
          label="New password"
          errors={errors}
          onEdit={(field) => setErrors((prev) => ({ ...prev, [field]: undefined }))}
        />
        {formError && (
          <p role="alert" className="text-base text-destructive">
            {formError}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full font-semibold" disabled={loading}>
          {loading ? "Saving…" : "Save password"}
        </Button>
      </form>
      {changed && <DeletePasskeysOffer onDone={goHome} />}
    </AuthShell>
  );
}
