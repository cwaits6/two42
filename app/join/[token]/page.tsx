import { cache } from "react";
import Link from "next/link";
import { AuthShell } from "@/app/(auth)/_components/AuthShell";
import { InvalidLink } from "@/app/(auth)/_components/InvalidLink";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/states/ErrorState";
import { groupPath } from "@/lib/groups/active";
import { askToJoinTitle, INVITE_INVALID_HELP } from "@/lib/groups/invites";
import { groupInviteViewer, loadGroupInvite } from "@/lib/groups/inviteLookup";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";
import { InviteSignupForm } from "./InviteSignupForm";
import { JoinGroupButton } from "./JoinGroupButton";
import { SignOutButton } from "./SignOutButton";
import { pageTitle } from "@/lib/pageTitle";
import { logError } from "@/lib/log";

interface PageProps {
  params: Promise<{ token: string }>;
}

// Memoized so generateMetadata() and the page share one service-role read.
const loadInvite = cache(async (token: string) => {
  const lookup = await loadGroupInvite(token);
  if (lookup.kind === "error") {
    logError("Join page: invite lookup failed", lookup.error, { route: "/join/[token]", step: lookup.step });
  }
  return lookup;
});

export async function generateMetadata({ params }: PageProps) {
  const { token } = await params;
  const lookup = await loadInvite(token);
  const title =
    lookup.kind !== "live"
      ? "Join a group"
      : lookup.invite.asksFirst
        ? askToJoinTitle(lookup.invite.groupName)
        : `Join ${lookup.invite.groupName}`;
  return pageTitle(title);
}

const EYEBROW = "Group invite";

/** A lookup failure carries no information about which tokens exist, so it may say so and offer a retry. */
function LoadFailed() {
  return (
    <AuthShell eyebrow={EYEBROW} title="Join a group">
      <ErrorState thing="this invite" />
    </AuthShell>
  );
}

export default async function JoinByInvitePage({ params }: PageProps) {
  const { token } = await params;
  const lookup = await loadInvite(token);

  if (lookup.kind === "error") return <LoadFailed />;
  if (lookup.kind === "invalid") return <InvalidLink eyebrow={EYEBROW} help={INVITE_INVALID_HELP} />;

  const { invite } = lookup;
  const user = await getOptionalUser();
  const joinTitle = invite.asksFirst ? askToJoinTitle(invite.groupName) : `Join ${invite.groupName}`;

  if (!user) {
    return (
      <AuthShell
        eyebrow={EYEBROW}
        title={joinTitle}
        kicker={
          invite.asksFirst
            ? `${invite.groupName} is a group at ${invite.orgName}. Enter your name and email, and a leader will review your request.`
            : `${invite.groupName} is a group at ${invite.orgName}. Enter your name and email, and we'll email you a link to set up your account.`
        }
        altPrompt="Already have an account?"
        altLabel="Sign in"
        altHref={`/login?redirect=${encodeURIComponent(`/join/${token}`)}`}
      >
        <InviteSignupForm token={token} groupName={invite.groupName} asksFirst={invite.asksFirst} />
      </AuthShell>
    );
  }

  const supabase = await createClient();
  const [{ data: profile, error: profileError }, { data: membership, error: membershipError }] =
    await Promise.all([
      supabase.from("profiles").select("org_id, role").eq("id", user.id).maybeSingle(),
      supabase
        .from("group_members")
        .select("id")
        .eq("group_id", invite.groupId)
        .eq("profile_id", user.id)
        .maybeSingle(),
    ]);
  if (profileError || membershipError) {
    logError("Join page: viewer lookup failed", profileError ?? membershipError, { route: "/join/[token]" });
    return <LoadFailed />;
  }

  const viewer = groupInviteViewer(invite, profile, membership);
  if (viewer === "different_account") {
    return (
      <AuthShell
        eyebrow={EYEBROW}
        title="This link is for a different account"
        kicker="Sign out, then open the link again to join with another email address."
      >
        <SignOutButton />
      </AuthShell>
    );
  }

  if (viewer === "member") {
    return (
      <AuthShell eyebrow={EYEBROW} title={`You're already in ${invite.groupName}`}>
        <Button
          size="lg"
          className="w-full font-semibold"
          nativeButton={false}
          render={<Link href={groupPath(invite.groupId, "/dashboard")} />}
        >
          Open group
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      eyebrow={EYEBROW}
      title={joinTitle}
      kicker={`You're invited to ${invite.groupName} at ${invite.orgName}.`}
    >
      <JoinGroupButton
        token={token}
        groupId={invite.groupId}
        groupName={invite.groupName}
        asksFirst={invite.asksFirst}
      />
    </AuthShell>
  );
}
