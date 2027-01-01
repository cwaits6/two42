import Link from "next/link";
import { AuthShell } from "@/app/(auth)/_components/AuthShell";
import { InvalidLink } from "@/app/(auth)/_components/InvalidLink";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/states/ErrorState";
import { logError } from "@/lib/log";
import { hashToken, isAccountRequestToken } from "@/lib/members/accountRequests";
import { LINK_INVALID_HELP } from "@/lib/members/linkAccount";
import { pageTitle } from "@/lib/pageTitle";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";
import { LinkAccountButtons } from "./LinkAccountButtons";

interface PageProps {
  params: Promise<{ token: string }>;
}

const TITLE = "Link to your account";
const EYEBROW = "Link to account";

export const generateMetadata = () => pageTitle(TITLE);

/**
 * Where an account holder answers a request to link a member without an
 * account to their account. The request is read on the viewer's own client
 * through a function that returns it only to the account it names, so every
 * other viewer gets the same dead-link card as an unknown token.
 */
export default async function LinkAccountPage({ params }: PageProps) {
  const { token } = await params;
  if (!isAccountRequestToken(token)) return <InvalidLink eyebrow={EYEBROW} help={LINK_INVALID_HELP} />;

  const user = await getOptionalUser();
  if (!user) {
    return (
      <AuthShell
        eyebrow={EYEBROW}
        title={TITLE}
        kicker="Sign in to the account this email was sent to, then answer the request."
      >
        <Button
          size="lg"
          className="w-full font-semibold"
          nativeButton={false}
          render={<Link href={`/login?redirect=${encodeURIComponent(`/link-account/${token}`)}`} />}
        >
          Sign in
        </Button>
      </AuthShell>
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("member_without_account_link_preview", {
    _token_hash: hashToken(token),
  });
  if (error && error.code !== "ML001") {
    logError("Link account page: request lookup failed", error, {
      route: "/link-account/[token]",
      ids: { user: user.id },
    });
    return (
      <AuthShell eyebrow={EYEBROW} title={TITLE}>
        <ErrorState thing="this request" />
      </AuthShell>
    );
  }
  const request = data?.[0];
  if (error || !request) return <InvalidLink eyebrow={EYEBROW} help={LINK_INVALID_HELP} />;

  const asker = request.requester_name || "A leader";
  return (
    <AuthShell
      eyebrow={EYEBROW}
      title="Is this you?"
      kicker={`${asker} added ${request.member_name} to ${request.group_name} before you had a two42 account, and asked to link that member to your account.`}
    >
      <div className="space-y-6">
        <div className="space-y-1 rounded-lg border bg-muted/50 p-4">
          <p className="text-lg text-muted-foreground">Member without an account</p>
          <p className="text-lg font-semibold">{request.member_name}</p>
          <p className="text-lg text-muted-foreground">{request.group_name}</p>
          {request.household_id && (
            <p className="text-lg text-muted-foreground">{request.household_name} household</p>
          )}
        </div>
        <p className="text-lg text-muted-foreground">
          {request.household_id
            ? `If you link, that member's groups, teams, serving dates and family links move to your account, and you're added to the household named ${request.household_name}. The member without an account is deleted. This can't be undone.`
            : "If you link, that member's groups, teams, serving dates and family links move to your account and the member without an account is deleted. This can't be undone."}
        </p>
        <LinkAccountButtons
          token={token}
          memberName={request.member_name}
          householdId={request.household_id || null}
        />
      </div>
    </AuthShell>
  );
}
