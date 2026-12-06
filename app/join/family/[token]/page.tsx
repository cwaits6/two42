import Link from "next/link";
import { AuthShell } from "@/app/(auth)/_components/AuthShell";
import { InvalidLink } from "@/app/(auth)/_components/InvalidLink";
import { SignOutButton } from "@/app/join/[token]/SignOutButton";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/states/ErrorState";
import { loadHouseholdInvite } from "@/lib/households/inviteLookup";
import { pageTitle } from "@/lib/pageTitle";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";
import { CHURCH_ADMIN_INVALID_HELP } from "@/lib/groups/invites";
import { FamilyRequestForm } from "./FamilyRequestForm";
import { JoinHouseholdButton } from "./JoinHouseholdButton";
import { DIFFERENT_ACCOUNT_TEXT, householdInviteVerdict } from "./joinVerdict";
import { logError } from "@/lib/log";

interface PageProps {
  params: Promise<{ token: string }>;
}

const TITLE = "Join your household";
const EYEBROW = "Household invite";

/** A lookup failure carries no information about which tokens exist, so it may say so and offer a retry. */
function LoadFailed() {
  return (
    <AuthShell eyebrow={EYEBROW} title={TITLE}>
      <ErrorState thing="this invite" />
    </AuthShell>
  );
}

function Invalid() {
  return <InvalidLink eyebrow={EYEBROW} help={CHURCH_ADMIN_INVALID_HELP} />;
}

export const generateMetadata = () => pageTitle(TITLE);

export default async function FamilyJoinPage({ params }: PageProps) {
  const { token } = await params;

  const lookup = await loadHouseholdInvite(token);
  // A lookup failure carries no information about which tokens exist, so it
  // may say so and offer a retry; every dead-link state shares one message.
  if (lookup.kind === "error") {
    logError("Family join page: invite lookup failed", lookup.error, { route: "/join/family/[token]" });
    return <LoadFailed />;
  }
  if (lookup.kind === "invalid") return <Invalid />;
  const { invite, member: familyMember, familyName: unitName, memberName } = lookup.live;
  const familyUnit = unitName === null ? null : { family_name: unitName };

  const invitedAs = (
    <div className="rounded-lg bg-muted/50 border p-4 space-y-1">
      <p className="text-lg text-muted-foreground">Invited as</p>
      <p className="font-semibold text-lg">{memberName}</p>
      {familyUnit?.family_name && (
        <p className="text-lg text-muted-foreground">
          {familyUnit.family_name} household
        </p>
      )}
    </div>
  );

  const user = await getOptionalUser();

  if (!user) {
    return (
      <AuthShell
        eyebrow={EYEBROW}
        title={TITLE}
        kicker={
          familyUnit?.family_name
            ? `You're listed in the ${familyUnit.family_name} household. Ask for your own account to sign in and appear in your church's directory.`
            : "Ask for your own account to sign in and appear in your church's directory."
        }
        altPrompt="Already have an account?"
        altLabel="Sign in"
        altHref={`/login?redirect=${encodeURIComponent(`/join/family/${token}`)}`}
      >
        <div className="space-y-6">
          {invitedAs}

          <p className="text-lg text-muted-foreground">
            A church admin reviews each request, then emails you a link to set up your account.
          </p>

          <FamilyRequestForm token={token} email={invite.invite_email} />
        </div>
      </AuthShell>
    );
  }

  const { data: profile, error: profileError } = await (await createClient())
    .from("profiles")
    .select("org_id, role, family_id")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    logError("Family join page: viewer lookup failed", profileError, { route: "/join/family/[token]" });
    return <LoadFailed />;
  }

  const verdict = householdInviteVerdict({ invite, member: familyMember, profile, user });
  if (verdict === "joined" || verdict === "invalid" || !familyUnit) return <Invalid />;
  const familyName = familyUnit.family_name;

  if (verdict === "different_account") {
    return (
      <AuthShell
        eyebrow={EYEBROW}
        title="This link is for a different account"
        kicker={DIFFERENT_ACCOUNT_TEXT}
      >
        <SignOutButton />
      </AuthShell>
    );
  }

  if (verdict === "other_household") {
    return (
      <AuthShell
        eyebrow={EYEBROW}
        title="You're already in a household"
        kicker={`Ask a church admin to move you to the ${familyName} household.`}
      >
        <Button
          size="lg"
          variant="outline"
          className="w-full font-semibold"
          nativeButton={false}
          render={<Link href="/dashboard" />}
        >
          Go to Home
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      eyebrow={EYEBROW}
      title="Join this household"
      kicker={`You're invited to join the ${familyName} household.`}
    >
      <div className="space-y-6">
        {invitedAs}
        <JoinHouseholdButton token={token} familyName={familyName} />
      </div>
    </AuthShell>
  );
}
