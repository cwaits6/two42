// Copied from lib/reports/copy.ts in the web app; keep the two in step.
// The app holds the members its Reports page shows.
export type ReportKind = "prayer_request" | "prayer_comment" | "announcement_comment" | "profile";

export const KIND_LABEL: Record<ReportKind | "message", string> = {
  prayer_request: "Prayer request",
  prayer_comment: "Prayer comment",
  announcement_comment: "Announcement comment",
  profile: "Profile",
  message: "Message",
};

export function wherePosted(
  kind: ReportKind,
  place: { groupName?: string | null; parentTitle?: string | null } = {},
): string {
  const inGroup = place.groupName ? ` in ${place.groupName}` : "";
  switch (kind) {
    case "prayer_request":
      return `Prayer request${inGroup}`;
    case "prayer_comment":
      return `Comment on a prayer request${inGroup}`;
    case "announcement_comment":
      return place.parentTitle ? `Comment on “${place.parentTitle}”${inGroup}` : `Comment on an announcement${inGroup}`;
    case "profile":
      return "Directory";
  }
}

export function deleteLabel(kind: ReportKind): string {
  switch (kind) {
    case "prayer_request":
      return "Delete request";
    case "profile":
      return "Delete photo";
    default:
      return "Delete comment";
  }
}
