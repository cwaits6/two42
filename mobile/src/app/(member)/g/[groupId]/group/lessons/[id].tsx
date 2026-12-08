import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { LessonDetail } from "@/screens/LessonDetail";
import { Screen } from "@/ui/Screen";

export default function LessonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { group } = useGroup();
  const router = useRouter();
  const base = `/g/${group.groupId}/group/lessons`;
  return (
    <>
      <Stack.Screen options={{ title: "Lesson" }} />
      <Screen>
        <LessonDetail
          id={id}
          editInHeader
          onOpenLesson={(lessonId) => router.push(`${base}/${lessonId}` as Href)}
          onOpenSeries={(seriesId) => router.push(`${base}/series/${seriesId}` as Href)}
        />
      </Screen>
    </>
  );
}
