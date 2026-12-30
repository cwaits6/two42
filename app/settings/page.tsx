import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { INFO_LINKS } from "@/components/layout/infoLinks";
import { redirect } from "next/navigation";
import { DisplayCard } from "./DisplayCard";
import { SignInSecurityCard } from "./SignInSecurityCard";
import { NotificationsCard } from "./NotificationsCard";
import { FeedbackCard } from "./FeedbackCard";
import { YourDataCard } from "./YourDataCard";
import { BlockedPeopleCard } from "./BlockedPeopleCard";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { listBlockedPeople } from "@/lib/moderation/blockedPeople";
import { resolveRequestOrgId } from "@/lib/org";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { NO_ROW } from "@/lib/landing";
import { getPlatformAdmin } from "@/lib/platform/access";
import { isMemberRole } from "@/lib/roles";
import { logError } from "@/lib/log";
import { NOTICE_COLUMNS, PROFILE_NOTICE_COLUMNS } from "@/lib/notifications/choices";
import { ErrorState } from "@/components/states/ErrorState";
import { pageTitle } from "@/lib/pageTitle";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";

export const generateMetadata = () => pageTitle("Settings");

export default async function SettingsPage() {
  const supabase = await createClient();

  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const { data: profile, error } = await supabase
    .from("profiles")
    .select(`role, ${PROFILE_NOTICE_COLUMNS}` as const)
    .eq("id", user.id)
    .single();

  const member = profile && isMemberRole(profile.role) ? profile : null;
  if (!member) {
    // A person waiting for approval, and an operator who belongs to no church
    // and so has no profile, still need the sign-in card. A failed read is not
    // a missing row; Home reports it.
    const isOperator = error?.code === NO_ROW && (await getPlatformAdmin()) !== null;
    if (!isOperator && !profile) redirect("/dashboard");
  }

  const { data: choices, error: choicesError } = member
    ? await supabase.from("notification_choices").select(NOTICE_COLUMNS).eq("profile_id", user.id).maybeSingle()
    : { data: null, error: null };
  if (member && !choices) logError("Failed to load the notification settings", choicesError ?? { code: "no_rows" });

  const orgId = member ? await resolveRequestOrgId(supabase, { label: "Settings blocked people" }) : null;
  const blocked = orgId ? await listBlockedPeople(supabase, orgId, user.id, await readHiddenPeople()) : null;

  return (
    <PageContainer>
      {member ? (
        <PageHeader title="Settings" />
      ) : profile ? (
        <PageHeader title="Settings" backHref="/dashboard" backLabel="Back to Home" />
      ) : (
        <PageHeader title="Settings" backHref="/platform" backLabel="Back to Platform" />
      )}

      <div className="space-y-6">
        <DisplayCard />
        <SignInSecurityCard currentEmail={user.email ?? ""} />
        {member && (
          <>
            {choices ? (
              <NotificationsCard
                userId={user.id}
                initial={{
                  ...choices,
                  email_group_announcements: member.email_group_announcements ?? true,
                  email_announcements: member.email_announcements ?? true,
                  email_supper_club: member.email_supper_club ?? true,
                }}
              />
            ) : (
              <ErrorState thing="your notification settings" className="py-8" />
            )}
            <BlockedPeopleCard people={blocked} />
            <FeedbackCard />
            <YourDataCard />
          </>
        )}
      </div>

      <nav aria-label="Privacy, terms and help" className="mt-8 flex flex-wrap gap-x-6">
        {INFO_LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="inline-flex min-h-11 items-center text-base font-semibold text-brand-primary-text underline underline-offset-4 hover:text-foreground"
          >
            {link.label}
          </Link>
        ))}
      </nav>
    </PageContainer>
  );
}
