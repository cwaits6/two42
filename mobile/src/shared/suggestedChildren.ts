// Copied from components/household/SuggestedChildren.tsx in the web app; keep the two in step.
import type { SuggestedChild } from "@/data/profileRecords";
import { gradeFor, gradeLabel } from "@/shared/grade";

/** "Birthday March 3": never a year, which two42 doesn't keep for a suggested child. */
export function childDetails(child: SuggestedChild, today: Date): string[] {
  const details: string[] = [];
  if (child.birth_month && child.birth_day) {
    const day = new Date(Date.UTC(2000, child.birth_month - 1, child.birth_day));
    details.push(`Birthday ${day.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}`);
  }
  const grade = gradeFor(child.graduation_year, today);
  if (grade !== null) details.push(gradeLabel(grade));
  return details;
}

