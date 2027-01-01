// The Reports page's words. The phone app's Reports page holds a copy of them.
import { displayName, hasName, type NameParts } from "@/lib/names";
import { wherePosted, type ReportKind } from "@/lib/reports/copy";
import type { OpenContentReport } from "@/lib/reports/contentReports";
import { formatInZone } from "@/lib/time/zone";

export const REPORTS_SUBTITLE =
  "Messages, prayer requests, comments and profiles members reported. You see a copy of what was reported and where it was posted, with any note, earlier messages and photos the member sent.";

export const NO_OPEN_REPORTS = "No open reports.";

export function reportedAt(createdAt: string, timeZone: string): string {
  return formatInZone(createdAt, timeZone, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A person on a report, or `missing` once their account is deleted. */
export function personName(person: NameParts | null, missing: string): string {
  return person && hasName(person) ? displayName(person) : missing;
}

export const NO_SENDER = "someone no longer in Messages";

/** "Reported by Ana Okafor · Dec 17, 2026, 10:00 AM" */
export function reportedByLine(reporter: OpenContentReport["reporter"], createdAt: string, timeZone: string): string {
  return `Reported by ${personName(reporter, "a deleted account")} · ${reportedAt(createdAt, timeZone)}`;
}

/** "Reported by Ana Okafor on Dec 17, 2026, 10:00 AM", on a message's card. */
export function messageReportedByLine(reporter: NameParts | null, createdAt: string, timeZone: string): string {
  return `Reported by ${personName(reporter, "a deleted account")} on ${reportedAt(createdAt, timeZone)}`;
}

/** "Deleted by …" for a post, comment or photo; "Removed by …" for a message. */
export function resolvedByLine(verb: "Deleted" | "Removed", resolver: NameParts | null, resolvedAt: string, timeZone: string): string {
  return `${verb} by ${personName(resolver, "a deleted account")} on ${reportedAt(resolvedAt, timeZone)}`;
}

export function contentWhere(report: Pick<OpenContentReport, "kind" | "group_name" | "parent_title">): string {
  return wherePosted(report.kind, { groupName: report.group_name, parentTitle: report.parent_title });
}

/** Who wrote it, as the copy card shows them; a profile's card is the person themselves. */
export function contentWriter(report: Pick<OpenContentReport, "kind" | "author" | "anonymous">): string | null {
  if (report.kind === "profile") return null;
  if (report.anonymous) return "Anonymous";
  return personName(report.author, "A deleted account");
}

export const TEXT_UNAVAILABLE = "The text isn’t available.";

export function profilePhotoLabel(name: string | null): string {
  return name ? `${name}’s photo when it was reported` : "The photo when it was reported";
}

export function messagePhotoLabel(index: number, count: number): string {
  return `Photo ${index + 1} of ${count} in the reported message`;
}

export function missingPhotosLine(missing: number): string {
  return missing === 1 ? "1 photo isn't available." : `${missing} photos aren't available.`;
}

export const EARLIER_PHOTO = "Photo, not sent with the report";

/** What a removed message with no words was. */
export function removedPhotos(count: number): string {
  return count === 1 ? "A photo" : "Photos";
}

export function removedSubtitle(hasContent: boolean): string {
  return hasContent
    ? "Messages, posts, comments and photos deleted in the last 30 days."
    : "Messages deleted in the last 30 days.";
}

export const DISMISSED_TOAST = "Report dismissed.";
export const MESSAGE_DELETED_TOAST = "Message deleted.";
/** Another church admin dismissed or deleted the report first. */
export const ALREADY_CLOSED = "That report was already closed.";
export const ALREADY_DELETED = "It was already deleted. The report is closed.";

export const DELETED_TOAST: Record<ReportKind, string> = {
  prayer_request: "Request deleted.",
  prayer_comment: "Comment deleted.",
  announcement_comment: "Comment deleted.",
  profile: "Photo deleted.",
};

export const DELETE_ACTION: Record<ReportKind, string> = {
  prayer_request: "delete the request",
  prayer_comment: "delete the comment",
  announcement_comment: "delete the comment",
  profile: "delete the photo",
};

export const DELETE_MESSAGE_LABEL = "Delete message";

export const MESSAGE_CONFIRM = {
  title: "Delete this message?",
  description: "Everyone in the conversation sees “Removed by the church” in its place. This can’t be undone.",
};

export function confirmCopy(report: Pick<OpenContentReport, "kind" | "text">): { title: string; description: string } {
  switch (report.kind) {
    case "prayer_request":
      return {
        title: "Delete this prayer request?",
        description: "It’s deleted with its comments, for everyone who could see it. This can’t be undone.",
      };
    case "profile":
      return {
        title: "Delete this photo?",
        description: `${report.text ? `${report.text}’s photo` : "The photo"} is deleted from the directory. The name stays. This can’t be undone.`,
      };
    default:
      return {
        title: "Delete this comment?",
        description: "It’s deleted for everyone who could see it. This can’t be undone.",
      };
  }
}
