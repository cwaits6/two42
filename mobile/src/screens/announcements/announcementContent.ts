import { formatInZone } from "@/shared/zone";
import type { PublishChoice } from "@/shared/announcements";

/** The zone's everyday name, such as "Eastern Time", or its id when the phone has no name for it. */
export function zoneName(timeZone: string, at: Date = new Date()): string {
  let part: string | undefined;
  try {
    part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value;
  } catch {
    part = undefined;
  }
  return part && !/^GMT/.test(part) ? part : timeZone.replace(/_/g, " ");
}

/** The web form's line for a save that landed. */
export function successMessage(choice: PublishChoice, publishedAt: string | null, timeZone: string): string {
  if (choice === "draft") return "Draft saved.";
  if (choice === "now" || !publishedAt) return "Announcement published.";
  const when = formatInZone(publishedAt, timeZone, {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Announcement scheduled for ${when}, ${zoneName(timeZone)}.`;
}

/** The date a Drafts and scheduled row shows: when a draft was made, or when a scheduled one goes out. */
export function listedDate(a: { is_published: boolean; published_at: string | null; created_at: string }, zone: string) {
  const when = a.is_published ? (a.published_at ?? a.created_at) : a.created_at;
  return formatInZone(when, zone, { month: "short", day: "numeric", year: "numeric" });
}
