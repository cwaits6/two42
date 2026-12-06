import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";

import { useGroup } from "@/member/GroupContext";
import { Notice } from "@/screens/supperClub/Notice";
import { backend } from "@/services";
import { announcementStatus } from "@/shared/announcements";
import { useStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";
import { Card } from "@/ui/Card";
import { Row } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

import { announcementSession, noticeFor } from "./announcementSession";
import { listedDate } from "./announcementContent";
import { managesAnnouncements } from "./managesAnnouncements";

/** Drafts and scheduled: the announcements members can't see yet, each opening its edit form. */
export function DraftsScreen() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const manages = managesAnnouncements(group);
  // Group members can read scheduled rows, so the route itself stays shut to everyone else.
  const { state, refresh, refreshing, reload } = useLoad(
    () => (manages ? backend.unpublishedAnnouncements(viewer, group.groupId) : Promise.resolve([])),
    [group.groupId, manages],
    "/g/[groupId]/announcements/drafts",
  );
  const session = useStore(announcementSession);
  const seen = useRef(session.writes);
  useEffect(() => {
    if (seen.current === session.writes) return;
    seen.current = session.writes;
    refresh();
  }, [session.writes, refresh]);

  if (!manages) {
    return (
      <>
        <Stack.Screen options={{ title: "Drafts and scheduled" }} />
        <Screen>
          <Empty message="Only people who manage this group’s announcements can see drafts and scheduled announcements." />
        </Screen>
      </>
    );
  }
  const now = new Date();
  const list = state.status === "ready" ? state.data : [];
  return (
    <>
      <Stack.Screen options={{ title: "Drafts and scheduled" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Notice notice={noticeFor(session, group.groupId)} />
        {state.status === "loading" ? <Loading label="Loading drafts and scheduled announcements" /> : null}
        {state.status === "failed" ? (
          <Failed what="drafts and scheduled announcements" reference={state.reference} onRetry={reload} />
        ) : null}
        {state.status === "ready" && list.length === 0 ? (
          <Empty message="No drafts or scheduled announcements." />
        ) : null}
        {list.length > 0 ? (
          <Card>
            {list.map((a) => (
              <Row
                key={a.id}
                label={a.title}
                detail={`${announcementStatus(a, now)} · ${listedDate(a, viewer.timeZone)}`}
                accessibilityHint="Opens the announcement to edit it"
                onPress={() => router.push(`/g/${group.groupId}/announcements/edit/${a.id}` as Href)}
                testID={`draft-${a.id}`}
              />
            ))}
          </Card>
        ) : null}
      </Screen>
    </>
  );
}
