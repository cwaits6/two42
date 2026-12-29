import LessonFormScreen from "@/app/(member)/g/[groupId]/group/lessons/lesson-form";
import { LessonsInHome } from "@/screens/lessons/lessonsPlace";

export default function HomeLessonForm() {
  return (
    <LessonsInHome>
      <LessonFormScreen />
    </LessonsInHome>
  );
}
