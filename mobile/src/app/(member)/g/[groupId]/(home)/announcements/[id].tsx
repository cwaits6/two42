import { Stack, useLocalSearchParams } from "expo-router";

import { AnnouncementDetail } from "@/screens/AnnouncementDetail";
import { Screen } from "@/ui/Screen";

export default function AnnouncementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: "Announcement" }} />
      <Screen>
        <AnnouncementDetail id={id} />
      </Screen>
    </>
  );
}
