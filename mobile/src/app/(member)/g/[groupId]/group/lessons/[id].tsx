import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";

import { LessonDetail } from "@/screens/LessonDetail";
import { useLessonsBase } from "@/screens/lessons/lessonsPlace";
import { Screen } from "@/ui/Screen";

export default function LessonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const base = useLessonsBase();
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
