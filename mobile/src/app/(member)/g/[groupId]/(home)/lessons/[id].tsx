import LessonScreen from "@/app/(member)/g/[groupId]/group/lessons/[id]";
import { LessonsInHome } from "@/screens/lessons/lessonsPlace";

export default function HomeLesson() {
  return (
    <LessonsInHome>
      <LessonScreen />
    </LessonsInHome>
  );
}
