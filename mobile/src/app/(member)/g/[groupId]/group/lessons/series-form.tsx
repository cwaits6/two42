import { useLocalSearchParams } from "expo-router";

import { SeriesForm } from "@/screens/lessons/SeriesForm";

export default function SeriesFormScreen() {
  const { id, from } = useLocalSearchParams<{ id?: string; from?: string }>();
  return <SeriesForm id={id} fromSeriesPage={from === "series"} />;
}
