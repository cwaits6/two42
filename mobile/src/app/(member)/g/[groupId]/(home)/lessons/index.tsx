import Lessons from "@/app/(member)/g/[groupId]/group/lessons/index";
import { LessonsInHome } from "@/screens/lessons/lessonsPlace";

export default function HomeLessons() {
  return (
    <LessonsInHome>
      <Lessons />
    </LessonsInHome>
  );
}
