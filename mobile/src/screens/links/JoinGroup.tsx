import { useRouter, type Href } from "expo-router";
import { useRef, useState } from "react";

import { markGroupsChanged } from "@/member/groupsChanged";
import { signOutHere } from "@/auth/signOutHere";
import { backend } from "@/services";
import {
  ASK_TO_JOIN_BUTTON,
  askToJoinTitle,
  INVITE_INVALID_HELP,
  JOIN_PENDING_TITLE,
  joinPendingText,
  leaderPendingText,
  memberLeaderPendingText,
} from "@/shared/invites";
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
  LinkHeading,
  Notice,
  SignInInstead,
  useMounted,
  useSignedIn,
} from "./LinkParts";

const ROUTE = "/join/[token]";
const NAME_REQUIRED = "Enter your name.";

/** A group invite link: the same steps as the web's join page, for whoever opens it. */
export function JoinGroup({ token }: { token: string }) {
  const signedIn = useSignedIn();
  const { state, reload } = useLoad(() => backend.groupInvite(token), [token, signedIn], ROUTE);

  if (state.status === "loading") return <Loading rows={1} label="Loading this invite" />;
  if (state.status === "failed") return <Failed what="this invite" reference={state.reference} onRetry={reload} />;
  const invite = state.data;
  if (invite.kind === "failed") return <Failed what="this invite" reference={invite.reference} onRetry={reload} />;
  if (invite.kind === "invalid") return <InvalidLink help={INVITE_INVALID_HELP} />;
  if (invite.kind === "refused") {
    return (
      <>
        <LinkHeading title="Join a group" />
        <FormError message={invite.message} />
        <GoHome />
      </>
    );
  }

  const joinTitle = invite.asksFirst ? askToJoinTitle(invite.groupName) : `Join ${invite.groupName}`;
  if (invite.viewer === "signed_out") {
    return (
      <>
        <LinkHeading
          title={joinTitle}
          kicker={
            invite.asksFirst
              ? `${invite.groupName} is a group at ${invite.orgName}. Enter your name and email, and a leader will review your request.`
              : `${invite.groupName} is a group at ${invite.orgName}. Enter your name and email, and we'll email you a link to set up your account.`
          }
        />
        <InviteSignupForm token={token} groupName={invite.groupName} asksFirst={invite.asksFirst} />
        <SignInInstead />
      </>
    );
  }
  if (invite.viewer === "different_account") {
    return (
      <>
        <LinkHeading
          title="This link is for a different account"
          kicker="Sign out, then open the link again to join with another email address."
        />
        <Button kind="secondary" label="Sign out" onPress={() => void signOutHere()} />
      </>
    );
  }
  if (invite.viewer === "member") {
    return (
      <>
        <LinkHeading title={`You're already in ${invite.groupName}`} />
        <OpenGroup groupId={invite.groupId} />
      </>
    );
  }
  return (
    <>
      <LinkHeading title={joinTitle} kicker={`You're invited to ${invite.groupName} at ${invite.orgName}.`} />
      <JoinGroupButton token={token} groupId={invite.groupId} groupName={invite.groupName} asksFirst={invite.asksFirst} />
    </>
  );
}

function OpenGroup({ groupId }: { groupId: string }) {
  const router = useRouter();
  // A leader may have added them since the groups were read; the group's page waits for the reread.
  const open = () => {
    markGroupsChanged();
    router.replace(`/g/${groupId}` as Href);
  };
  return <Button label="Open group" onPress={open} />;
}

function JoinGroupButton({
  token,
  groupId,
  groupName,
  asksFirst,
}: {
  token: string;
  groupId: string;
  groupName: string;
  asksFirst: boolean;
}) {
  const router = useRouter();
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    const result = await backend.joinGroupInvite(token);
    if (result.ok && result.outcome !== "requested") markGroupsChanged();
    if (!mounted.current) return;
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (result.outcome === "requested") {
      setRequested(true);
      return;
    }
    router.replace(`/g/${groupId}` as Href);
  }

  if (requested) {
    return (
      <Notice>
        {asksFirst ? (
          <>
            <Text variant="heading">{JOIN_PENDING_TITLE}</Text>
            <Text variant="body">{memberLeaderPendingText(groupName)}</Text>
          </>
        ) : (
          <Text variant="body">{`Request sent. A leader of ${groupName} will review it.`}</Text>
        )}
        <Button kind="secondary" label="Go to Home" onPress={() => router.replace("/")} />
      </Notice>
    );
  }
  return (
    <>
      <FormError message={error} />
      <Button
        label={busy ? (asksFirst ? "Sending…" : "Joining…") : asksFirst ? ASK_TO_JOIN_BUTTON : "Join group"}
        busy={busy}
        onPress={join}
        testID="join-group"
      />
    </>
  );
}

function InviteSignupForm({ token, groupName, asksFirst }: { token: string; groupName: string; asksFirst: boolean }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  // What was sent, so a resend goes to the address the confirmation names even if the fields changed meanwhile.
  const [sent, setSent] = useState<{ name: string; email: string } | null>(null);
  const sentTo = sent?.email ?? null;
  const [held, setHeld] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [waitingForLeader, setWaitingForLeader] = useState(false);
  const [joining, setJoining] = useState<string | null>(groupName);
  const [resent, setResent] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);

  async function send(to: { name: string; email: string }): Promise<"sent" | "held" | "waiting" | false> {
    // The keyboard's send key bypasses the busy button.
    if (pending.current) return false;
    pending.current = true;
    setError(null);
    setSending(true);
    const result = await backend.requestGroupInvite(token, to.name, to.email).finally(() => {
      pending.current = false;
    });
    setSending(false);
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    if (result.pending) {
      setWaitingForLeader(result.awaiting === "leader");
      return "waiting";
    }
    if (result.groupName !== undefined) setJoining(result.groupName);
    return result.emailSent ? "sent" : "held";
  }

  async function submit() {
    if (!name.trim()) {
      setNameError(NAME_REQUIRED);
      return;
    }
    const to = { name: name.trim(), email: email.trim() };
    const result = await send(to);
    if (!result) return;
    setWaiting(result === "waiting");
    setHeld(result === "held");
    setSent(to);
  }

  async function sendAgain() {
    if (!sent) return;
    setResent(false);
    const result = await send(sent);
    if (!result) return;
    setWaiting(result === "waiting");
    setHeld(result === "held");
    setResent(result === "sent");
  }

  if (sentTo && waiting) {
    return (
      <Notice>
        <Text variant="heading">{JOIN_PENDING_TITLE}</Text>
        <Text variant="body">
          {waitingForLeader ? leaderPendingText(groupName, sentTo) : joinPendingText(groupName, sentTo)}
        </Text>
      </Notice>
    );
  }

  if (sentTo && held) {
    return (
      <Notice>
        <Text variant="heading">{"We couldn't send your email"}</Text>
        <Text variant="body">
          {`You're added, but we couldn't send a link to ${sentTo} right now. Open this invite link again later and choose Continue to get it. If the link no longer works, ask a leader of the group for a new one.`}
        </Text>
      </Notice>
    );
  }
  if (sentTo) {
    return (
      <Notice>
        <Text variant="heading">Check your email</Text>
        <Text variant="body">{`We sent a link to ${sentTo} to set up your account.${joining ? ` Open it to finish joining ${joining}.` : ""}`}</Text>
        <Text variant="callout">{"Didn't get it? Check your spam folder, or send it again."}</Text>
        <FormError message={error} />
        <Button kind="secondary" label={sending ? "Sending…" : "Send again"} busy={sending} onPress={sendAgain} />
        {resent ? <Text variant="callout">Sent again.</Text> : null}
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
        testID="invite-name"
      />
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        placeholder="your@email.com"
        autoComplete="email"
        textContentType="emailAddress"
        keyboardType="email-address"
        autoCapitalize="none"
        returnKeyType="send"
        onSubmitEditing={submit}
        testID="invite-email"
      />
      <FormError message={error} />
      <AccountAgeNotice />
      <Button
        label={sending ? "Sending…" : asksFirst ? ASK_TO_JOIN_BUTTON : "Continue"}
        busy={sending}
        onPress={submit}
        testID="invite-continue"
      />
    </>
  );
}
