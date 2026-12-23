import { createClient } from "@/lib/supabase/server";
import { mintSignedUrl, mintSignedUrls } from "@/lib/storage/read";
import { redirect } from "next/navigation";
import { displayName, initials } from "@/lib/names";
import { PrayerBoard } from "@/components/prayer/PrayerBoard";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { logError } from "@/lib/log";
import { getPrayerTeam } from "@/lib/groups/prayerTeam";
import { loadPrayerKeys } from "@/lib/prayer/keys";
import { readPrayerBoard } from "@/lib/prayer/board";
import { withHiddenWriter } from "@/lib/prayer/comments";
import { withHiddenAuthor } from "@/lib/prayer/wallRow";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { requireActiveGroup } from "@/lib/groups/server";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { groupPageTitle } from "@/lib/pageTitle";

export const generateMetadata = groupPageTitle("Prayer");

export default async function PrayerPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await requireActiveGroup(groupId);
  const supabase = await createClient();
  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("org_id, role, first_name, last_name, preferred_name, suffix, avatar_url")
    .eq("id", user.id)
    .single();
  if (!profile || profile.role === "pending") redirect("/dashboard");

  const keys = loadPrayerKeys();
  if (!keys) logError("Prayer keys are not configured", undefined, { route: "/g/[groupId]/prayer" });
  const [board, timeZone, prayerTeam] = await Promise.all([
    keys &&
      readPrayerBoard({ orgId: profile.org_id, groupId: group.id, viewerId: user.id, keys }),
    getOrgTimeZone(),
    getPrayerTeam(supabase, profile.org_id, group.id).catch(() => "unavailable" as const),
  ]);

  const header = (
    <PageHeader title="Prayer" subtitle="Post a request with your name or anonymously." />
  );

  if (!board || board === "failed") {
    return (
      <PageContainer size="wide">
        {header}
        <ErrorState thing="prayer requests" />
      </PageContainer>
    );
  }
  const wallRows = board.requests.map(withHiddenAuthor);
  const comments =
    board.comments &&
    Object.fromEntries(Object.entries(board.comments).map(([id, thread]) => [id, thread.map(withHiddenWriter)]));

  // Private buckets: exchange stored avatar URLs for signed URLs
  // before the wall rows and the composer's "me" reach client renders.
  const [signedWallAvatars, myAvatarUrl] = await Promise.all([
    mintSignedUrls(wallRows.map((r) => r.avatar_url)),
    mintSignedUrl(profile.avatar_url),
  ]);
  const signedRequests = wallRows.map((r, i) => ({
    ...r,
    avatar_url: signedWallAvatars[i],
  }));

  return (
    <PageContainer size="wide">
      {header}
      <PrayerBoard
        initialRequests={signedRequests}
        me={{
          id: user.id,
          name: displayName(profile),
          initials: initials(profile),
          avatarUrl: myAvatarUrl,
        }}
        group={{ id: group.id, name: group.name }}
        prayerTeam={prayerTeam === "unavailable" || prayerTeam === null ? prayerTeam : { name: prayerTeam.name }}
        timeZone={timeZone}
        initialComments={comments}
      />
    </PageContainer>
  );
}
