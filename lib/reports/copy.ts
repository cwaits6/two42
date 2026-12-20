import { displayName, type NameParts } from "@/lib/names";

export type ReportKind = "prayer_request" | "prayer_comment" | "announcement_comment" | "profile";

export const REPORT_KINDS: readonly ReportKind[] = ["prayer_request", "prayer_comment", "announcement_comment", "profile"];

/** The limit content_report_file() enforces on a note. */
export const REPORT_NOTE_MAX = 1000;

export const REPORT_SENT = "Thanks. A church admin will look at this.";

export const KIND_LABEL: Record<ReportKind | "message", string> = {
  prayer_request: "Prayer request",
  prayer_comment: "Prayer comment",
  announcement_comment: "Announcement comment",
  profile: "Profile",
  message: "Message",
};

/** The name a person goes by, for "Block Ana?" and the like. */
export function firstName(person: NameParts): string {
  return person.preferred_name?.trim() || person.first_name?.trim() || displayName(person);
}

/** Where the reported thing was posted, as the report dialog and the Reports page word it. */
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

export function reportTitle(kind: ReportKind, name?: string): string {
  switch (kind) {
    case "prayer_request":
      return "Report prayer request";
    case "profile":
      return name ? `Report ${name}’s profile` : "Report profile";
    default:
      return "Report comment";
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

export function blockTitle(name: string): string {
  return `Block ${name}?`;
}

export const BLOCK_HIDES = "Their prayer requests and comments are hidden from you on the web and in the iPhone app.";

/** What a block leaves showing: posts that don't name them, and posts in groups the blocker looks after. */
export const BLOCK_EXCEPTIONS =
  "Anonymous requests, comments with the name hidden, and posts in groups where you lead or moderate still show.";

export function blockBody(messagesOn: boolean): string {
  const messages = " In Messages, neither of you can start a direct message with the other or add the other to a chat.";
  return `${BLOCK_HIDES} ${BLOCK_EXCEPTIONS}${messagesOn ? messages : ""} They aren’t told.`;
}

export function blockedNotice(name: string): string {
  return `You blocked ${name}. Their posts are hidden from you, except anonymous ones and posts in groups where you lead or moderate.`;
}

export function blockStateFailed(name: string): string {
  return `Couldn’t check whether you blocked ${name}.`;
}
