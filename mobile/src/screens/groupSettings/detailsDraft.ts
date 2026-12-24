import type { DetailsSave, GroupDetails } from "@/data/groupSettingsBackend";
import { colorError, detailsChanges, type DetailsFields } from "@/shared/detailsChanges";

/** What Details holds: the typed name and description, and the fields its one Save writes. */
export type DetailsDraft = { name: string; description: string; fields: DetailsFields };

export const draftOf = (details: GroupDetails): DetailsDraft => ({
  name: details.name,
  description: details.description ?? "",
  fields: details.fields,
});

/** What a Save sends: each part only when it differs from what is saved, the text trimmed as the web sends it. */
export function detailsSave(saved: DetailsDraft, draft: DetailsDraft): DetailsSave {
  const name = draft.name.trim();
  const description = draft.description.trim();
  const save: DetailsSave = { ...detailsChanges(saved.fields, draft.fields) };
  if (name !== saved.name || description !== saved.description) save.group = { name, description: description || null };
  return save;
}

export const hasChanges = (save: DetailsSave): boolean => Object.keys(save).length > 0;

export type DetailsErrors = { name?: string; color?: string };

export function detailsErrors(draft: DetailsDraft): DetailsErrors {
  return { name: draft.name.trim() ? undefined : "Enter a group name.", color: colorError(draft.fields.color) };
}

/**
 * The new baseline once a Save ends: each part that landed moves only its own, so a failure keeps
 * the rest unsaved for a retry, and anything changed since Save stays unsaved.
 */
export function savedAfter(saved: DetailsDraft, sent: DetailsSave, landed: readonly ("group" | "color" | "settings")[]): DetailsDraft {
  const next: DetailsDraft = { ...saved, fields: { ...saved.fields } };
  if (sent.group && landed.includes("group")) {
    next.name = sent.group.name;
    next.description = sent.group.description ?? "";
  }
  if (sent.color && landed.includes("color")) next.fields.color = sent.color;
  const s = sent.settings;
  if (s && landed.includes("settings")) {
    next.fields.calendar = {
      calendar_meeting_details: s.calendar_meeting_details ?? saved.fields.calendar.calendar_meeting_details,
      calendar_event_notes: s.calendar_event_notes ?? saved.fields.calendar.calendar_event_notes,
      calendar_event_location: s.calendar_event_location ?? saved.fields.calendar.calendar_event_location,
    };
    next.fields.reminders = {
      enabled: s.event_reminders_enabled ?? saved.fields.reminders.enabled,
      defaultDays: s.event_reminder_default_days ?? saved.fields.reminders.defaultDays,
    };
    next.fields.supperClub = s.supper_club_enabled ?? saved.fields.supperClub;
    // A cleared text is sent as null, which is a change; only undefined means it wasn't sent.
    if (s.supper_about_hosting !== undefined) next.fields.aboutHosting = s.supper_about_hosting ?? "";
    next.fields.chat = s.chat_enabled ?? saved.fields.chat;
  }
  return next;
}

/** The confirm list's last line for team members the leader can't see. */
export function hiddenLine(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "1 more person whose name you can't see" : `${count} more people whose names you can't see`;
}
