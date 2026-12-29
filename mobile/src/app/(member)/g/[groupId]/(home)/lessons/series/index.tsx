import ManageSeriesScreen from "@/app/(member)/g/[groupId]/group/lessons/series/index";
import { LessonsInHome } from "@/screens/lessons/lessonsPlace";

export default function HomeManageSeries() {
  return (
    <LessonsInHome>
      <ManageSeriesScreen />
    </LessonsInHome>
  );
}
