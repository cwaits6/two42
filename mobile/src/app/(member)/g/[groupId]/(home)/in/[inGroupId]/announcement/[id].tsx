import { Stack, useLocalSearchParams } from "expo-router";

import { ItemGroupScope } from "@/member/ItemGroupScope";
import { AnnouncementDetail } from "@/screens/AnnouncementDetail";
import { Screen } from "@/ui/Screen";

export default function AnnouncementInGroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: "Announcement" }} />
      <Screen>
        <ItemGroupScope>
          <AnnouncementDetail id={id} namesGroup />
        </ItemGroupScope>
      </Screen>
    </>
  );
}
