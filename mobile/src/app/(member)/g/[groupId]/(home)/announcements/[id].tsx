import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { AnnouncementDetail } from "@/screens/AnnouncementDetail";
import { announcementSession } from "@/screens/announcements/announcementSession";
import { managesAnnouncements } from "@/screens/announcements/managesAnnouncements";
import { useStore } from "@/shared/store";
import { Screen } from "@/ui/Screen";

export default function AnnouncementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { group } = useGroup();
  const router = useRouter();
  const session = useStore(announcementSession);

  return (
    <>
      <Stack.Screen options={{ title: "Announcement" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          hidden={!managesAnnouncements(group)}
          onPress={() => router.push(`/g/${group.groupId}/announcements/edit/${id}` as Href)}
        >
          Edit
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {/* An edit made from this page reads the announcement again when the form closes. */}
        <AnnouncementDetail key={session.writes} id={id} />
      </Screen>
    </>
  );
}
