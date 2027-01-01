import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, type TextInputInstance } from "react-native";

import { backend } from "@/services";
import { EMAIL, EMAIL_MAX_LENGTH } from "@/shared/emailAddress";
import { failureMessage } from "@/shared/errorCopy";
import { INVALID_EMAIL, type MemberInviteResult } from "@/shared/memberInvite";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

import { FormFrame } from "./FormFrame";

export const INVITE_TITLE = "Invite to two42";

/** Sends a member without an account the email that sets up their account. */
export function InviteToTwo42({
  groupId,
  member,
  onSent,
  onRefused,
}: {
  groupId: string;
  member: { id: string; name: string; email: string };
  /** Called with the notice for the page beneath, before this one closes. */
  onSent: (notice: string) => void;
  /** Called when a send failed, which may still have saved the address on the member. */
  onRefused?: () => void;
}) {
  const colors = useColors();
  const back = useBackWhileOpen();
  const [email, setEmail] = useState(member.email);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const input = useRef<TextInputInstance>(null);
  // The field can't take the focus while it is off, so a refused address waits for the send to end.
  const refocus = useRef(false);
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    input.current?.focus();
  }, [busy]);

  async function send() {
    if (sending.current) return;
    const address = email.trim();
    if (address.length > EMAIL_MAX_LENGTH || !EMAIL.test(address)) {
      setError(INVALID_EMAIL);
      input.current?.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    const result = await backend
      .inviteMember(groupId, member.id, address)
      .catch((): MemberInviteResult => ({ sent: false, error: failureMessage("send the invite", "network") }));
    sending.current = false;
    if (result.sent) {
      onSent(`Invite sent to ${address}.`);
      if (!back()) setBusy(false);
      return;
    }
    refocus.current = result.field === "email";
    setError(result.error);
    setBusy(false);
    AccessibilityInfo.announceForAccessibility(result.error);
    onRefused?.();
  }

  return (
    <FormFrame title={INVITE_TITLE} busy={busy}>
      <Text variant="body" color={colors.muted}>
        {`${member.name} gets an email with a link to set up their account. Their groups, teams and serving dates stay with them.`}
      </Text>
      <Text variant="caption" color={colors.muted}>
        * Required
      </Text>
      <Field
        ref={input}
        label="Email *"
        value={email}
        onChangeText={(value) => {
          setEmail(value);
          setError(null);
        }}
        error={error}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        maxLength={EMAIL_MAX_LENGTH}
        editable={!busy}
        testID="member-invite-email"
      />
      <Text variant="body" color={colors.muted}>
        If they already have a two42 account, use Link to account instead.
      </Text>
      <Button label={busy ? "Sending…" : "Send invite"} busy={busy} onPress={() => void send()} testID="member-invite-send" />
    </FormFrame>
  );
}
