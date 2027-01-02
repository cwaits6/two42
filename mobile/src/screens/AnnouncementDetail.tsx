import { StyleSheet, View } from "react-native";

import type { Announcement } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { announcementParagraphs } from "@/shared/announcementText";
import { useLoad } from "@/shared/useLoad";
import { formatInZone } from "@/shared/zone";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AnnouncementResponses } from "./announcements/AnnouncementResponses";

export function AnnouncementBody({
  announcement,
  zone,
  groupName,
}: {
  announcement: Announcement;
  zone: string;
  groupName?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const date = formatInZone(announcement.published_at ?? announcement.created_at, zone, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  return (
    <View style={styles.body}>
      <Text variant="eyebrow" color={colors.marigoldText}>
        {(groupName ? `${groupName} · ${date}` : date).toUpperCase()}
      </Text>
      <Text variant="title">{announcement.title}</Text>
      {announcementParagraphs(announcement.content).map((paragraph, i) => (
        <Text
          key={i}
          variant={paragraph.kind === "heading" ? "heading" : "body"}
          color={paragraph.kind === "quote" ? colors.subtle : colors.espresso}
          style={paragraph.kind === "quote" ? styles.quote : undefined}
        >
          {paragraph.kind === "bullet" ? `•  ${paragraph.text}` : paragraph.text}
        </Text>
      ))}
      {/* Keyed to the announcement, so what is open for one never shows on the next. */}
      <AnnouncementResponses key={announcement.id} announcementId={announcement.id} title={announcement.title} />
    </View>
  );
}

/** Loads one announcement in the current group and shows it, or why it can't. `namesGroup` puts the group's name in the eyebrow. */
export function AnnouncementDetail({ id, namesGroup = false }: { id: string; namesGroup?: boolean }) {
  const { viewer, group } = useGroup();
  const { state, reload } = useLoad(
    () => backend.announcement(viewer, group.groupId, id),
    [group.groupId, id],
    "/g/[groupId]/announcements/[id]",
  );
  if (state.status === "loading") return <Loading rows={1} label="Loading the announcement" />;
  if (state.status === "failed") return <Failed what="the announcement" reference={state.reference} onRetry={reload} />;
  if (!state.data) return <Empty message="This announcement isn’t available. It may have been deleted." />;
  return <AnnouncementBody announcement={state.data} zone={viewer.timeZone} groupName={namesGroup ? group.name : undefined} />;
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    body: { gap: space.md },
    quote: { borderLeftWidth: 3, borderLeftColor: colors.clayTint, paddingLeft: space.md },
  }),
);
