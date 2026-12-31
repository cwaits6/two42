import { useRouter } from "expo-router";
import { useState } from "react";

import { markGroupsChanged } from "@/member/groupsChanged";
import { signOutHere } from "@/auth/signOutHere";
import { backend } from "@/services";
import { DIFFERENT_ACCOUNT_TEXT } from "@/shared/householdJoin";
import { CHURCH_ADMIN_INVALID_HELP } from "@/shared/invites";
import { useLoad } from "@/shared/useLoad";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import {
  AccountAgeNotice,
  FormError,
  GoHome,
  InvalidLink,
  InvitedAs,
  LinkHeading,
  Notice,
  SignInInstead,
  useMounted,
  useSignedIn,
} from "./LinkParts";

const ROUTE = "/join/family/[token]";
const TITLE = "Join your household";
const NAME_REQUIRED = "Enter your name.";

/** A household invite link: the same steps as the web's household join page. */
export function JoinHousehold({ token }: { token: string }) {
  const router = useRouter();
  const signedIn = useSignedIn();
  const { state, reload } = useLoad(() => backend.householdInvite(token), [token, signedIn], ROUTE);

  if (state.status === "loading") return <Loading rows={1} label="Loading this invite" />;
  if (state.status === "failed") return <Failed what="this invite" reference={state.reference} onRetry={reload} />;
  const invite = state.data;
  if (invite.kind === "failed") return <Failed what="this invite" reference={invite.reference} onRetry={reload} />;
  if (invite.kind === "invalid") return <InvalidLink help={CHURCH_ADMIN_INVALID_HELP} />;
  if (invite.kind === "refused") {
    return (
      <>
        <LinkHeading title={TITLE} />
        <FormError message={invite.message} />
        <GoHome />
      </>
    );
  }

  const invitedAs = <InvitedAs name={invite.memberName} familyName={invite.familyName} />;

  if (invite.viewer === "signed_out") {
    return (
      <>
        <LinkHeading
          title={TITLE}
          kicker={
            invite.familyName
              ? `You're listed in the ${invite.familyName} household. Ask for your own account to sign in and appear in your church's directory.`
              : "Ask for your own account to sign in and appear in your church's directory."
          }
        />
        {invitedAs}
        <Text variant="body">A church admin reviews each request, then emails you a link to set up your account.</Text>
        <FamilyRequestForm token={token} email={invite.inviteEmail ?? ""} />
        <SignInInstead />
      </>
    );
  }
  if (invite.viewer === "different_account") {
    return (
      <>
        <LinkHeading title="This link is for a different account" kicker={DIFFERENT_ACCOUNT_TEXT} />
        <Button kind="secondary" label="Sign out" onPress={() => void signOutHere()} />
      </>
    );
  }
  if (invite.viewer === "other_household") {
    return (
      <>
        <LinkHeading
          title="You're already in a household"
          kicker={
            invite.familyName
              ? `Ask a church admin to move you to the ${invite.familyName} household.`
              : "Ask a church admin to move you to this household."
          }
        />
        <Button kind="secondary" label="Go to Home" onPress={() => router.replace("/")} />
      </>
    );
  }
  return (
    <>
      <LinkHeading
        title="Join this household"
        kicker={
          invite.familyName
            ? `You're invited to join the ${invite.familyName} household.`
            : "You're invited to join this household."
        }
      />
      {invitedAs}
      <JoinHouseholdButton token={token} />
    </>
  );
}

function JoinHouseholdButton({ token }: { token: string }) {
  const router = useRouter();
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    const result = await backend.joinHousehold(token);
    if (result.ok) markGroupsChanged();
    if (!mounted.current) return;
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    router.replace("/profile/household");
  }

  return (
    <>
      <FormError message={error} />
      <Button label={busy ? "Joining…" : "Join household"} busy={busy} onPress={join} testID="join-household" />
      <Button kind="secondary" label="Cancel" disabled={busy} onPress={() => router.replace("/")} />
    </>
  );
}

function FamilyRequestForm({ token, email }: { token: string; email: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!name.trim()) {
      setNameError(NAME_REQUIRED);
      return;
    }
    setSending(true);
    const result = await backend.requestHouseholdAccess(token, name.trim(), message.trim());
    setSending(false);
    if (result.ok) setSent(true);
    else if (result.field === "name") setNameError(result.message);
    else setError(result.message);
  }

  if (sent) {
    return (
      <Notice>
        <Text variant="body">Request sent. A church admin will review it and email you a link to set up your account.</Text>
        <Button kind="secondary" label="Go to Home" onPress={() => router.replace("/")} />
      </Notice>
    );
  }
  return (
    <>
      <Field
        label="Name"
        value={name}
        onChangeText={(value) => {
          setName(value);
          setNameError(null);
        }}
        placeholder="Your name"
        autoComplete="name"
        textContentType="name"
        error={nameError}
        testID="household-name"
      />
      <Field label="Email" value={email} editable={false} whole />
      <Field label="Message" value={message} onChangeText={setMessage} multiline maxLength={2000} />
      <FormError message={error} />
      <AccountAgeNotice />
      <Button label={sending ? "Sending…" : "Request access"} busy={sending} onPress={submit} testID="household-request" />
    </>
  );
}
