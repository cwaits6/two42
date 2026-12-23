import { fillProfiles, type HiddenById } from "@/lib/people/hiddenPeople";
import type { ClassTeacherWithProfile } from "@/lib/types";

/**
 * The Leadership rows with hidden people named. Their own title ("Dr.") is a
 * profile detail, so it is left out even for someone who can read it; the title
 * the group gave them stays.
 */
export function withListedPeople(rows: ClassTeacherWithProfile[], hidden: HiddenById): ClassTeacherWithProfile[] {
  return fillProfiles(rows, hidden).map((row) =>
    row.profiles && hidden.has(row.profile_id) ? { ...row, profiles: { ...row.profiles, title: null } } : row,
  );
}
