import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { AnnouncementCard } from "@/screens/AnnouncementCard";
import { AnnouncementBody } from "@/screens/AnnouncementDetail";
import { announcementSession, noticeFor } from "@/screens/announcements/announcementSession";
import { managesAnnouncements } from "@/screens/announcements/managesAnnouncements";
import { Notice } from "@/screens/supperClub/Notice";
import { backend } from "@/services";
import { useStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { useToolbarIcon } from "@/ui/Icon";
import { AddFab } from "@/ui/AddFab";

const ROUTE = "/g/[groupId]/announcements";

export default function Announcements() {
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const manages = managesAnnouncements(group);
  const base = `/g/${group.groupId}/announcements`;
  const { state, refresh, refreshing, reload } = useLoad(
    () => backend.announcements(viewer, group.groupId),
    [group.groupId],
    ROUTE,
  );
  // A member's read never asks for drafts: the web reads them only for whoever manages announcements.
  const unpublished = useLoad(
    () => (manages ? backend.unpublishedAnnouncements(viewer, group.groupId) : Promise.resolve([])),
    [group.groupId, manages],
    ROUTE,
  );
  const session = useStore(announcementSession);
  const seen = useRef(session.writes);
  const refreshDrafts = unpublished.refresh;
  useEffect(() => {
    if (seen.current === session.writes) return;
    seen.current = session.writes;
    refresh();
    refreshDrafts();
  }, [session.writes, refresh, refreshDrafts]);
  // A line from an earlier visit says nothing about this one.
  useEffect(() => () => announcementSession.say(null), []);

  const selection = useSelection<string>((id) => `${base}/${id}` as Href);
  const list = state.status === "ready" ? state.data : [];
  const drafts = unpublished.state.status === "ready" ? unpublished.state.data : null;
  const open = list.find((a) => a.id === selection.selected) ?? null;
  const pullToRefresh = () => {
    refresh();
    unpublished.refresh();
  };

  return (
    <>
      <Stack.Screen options={{ title: "Announcements" }} />
      {Platform.OS === "android" ? (
        manages ? <AddFab label="Add announcement" onPress={() => router.push(`${base}/new` as Href)} /> : null
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            hidden={!manages}
            icon={toolbarIcon("add")}
            accessibilityLabel="Add announcement"
            onPress={() => router.push(`${base}/new` as Href)}
          />
        </Stack.Toolbar>
      )}
      <Screen onRefresh={pullToRefresh} refreshing={refreshing} wide={selection.wide}>
        <Text variant="callout" color={colors.muted}>
          {`News and updates for ${group.name}.`}
        </Text>
        <Notice notice={noticeFor(session, group.groupId)} />
        {manages ? (
          <Card>
            <Row
              icon="document"
              label="Drafts and scheduled"
              detail={drafts ? (drafts.length === 1 ? "1 announcement" : `${drafts.length} announcements`) : null}
              onPress={() => router.push(`${base}/drafts` as Href)}
              testID="announcements-drafts"
            />
          </Card>
        ) : null}
        {state.status === "loading" ? <Loading label="Loading announcements" /> : null}
        {state.status === "failed" ? <Failed what="announcements" reference={state.reference} onRetry={reload} /> : null}
        {manages && unpublished.state.status === "failed" ? (
          <Failed
            what="drafts and scheduled announcements"
            reference={unpublished.state.reference}
            onRetry={unpublished.reload}
          />
        ) : null}
        {/* As on the web, the empty line waits for the drafts read, so it never sits under a drafts count. */}
        {state.status === "ready" && list.length === 0 && (!manages || drafts?.length === 0) ? (
          <Empty
            message="No announcements yet."
            action={manages ? { label: "Add announcement", onPress: () => router.push(`${base}/new` as Href) } : undefined}
          />
        ) : null}
        {list.length > 0 ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose an announcement to read it here."
            list={list.map((announcement) => (
              <AnnouncementCard
                key={announcement.id}
                announcement={announcement}
                zone={viewer.timeZone}
                selected={announcement.id === selection.selected}
                onPress={() => selection.open(announcement.id)}
              />
            ))}
            detail={
              open ? (
                <DetailPane>
                  <Card>
                    <AnnouncementBody announcement={open} zone={viewer.timeZone} />
                  </Card>
                  {manages ? (
                    <Button
                      kind="secondary"
                      label="Edit announcement"
                      onPress={() => router.push(`${base}/edit/${open.id}` as Href)}
                    />
                  ) : null}
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}
