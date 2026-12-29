import SeriesScreen from "@/app/(member)/g/[groupId]/group/lessons/series/[id]";
import { LessonsInHome } from "@/screens/lessons/lessonsPlace";

export default function HomeSeries() {
  return (
    <LessonsInHome>
      <SeriesScreen />
    </LessonsInHome>
  );
}
