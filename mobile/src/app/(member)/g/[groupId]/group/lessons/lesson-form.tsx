import { useLocalSearchParams } from "expo-router";

import { LessonForm } from "@/screens/lessons/LessonForm";

export default function LessonFormScreen() {
  const { id, series } = useLocalSearchParams<{ id?: string; series?: string }>();
  return <LessonForm id={id} series={series} />;
}
