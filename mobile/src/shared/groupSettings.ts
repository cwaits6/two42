// Copied from lib/groups/settings.ts in the web app; keep the two in step.
import type { GroupSettings } from "@/data/groupSettingsBackend";

import { contrastRatio, HEX } from "./contrast";

export type GroupSettingsValues = Pick<
  GroupSettings,
  | "serving_link_mode"
  | "calendar_meeting_details"
  | "calendar_event_notes"
  | "calendar_event_location"
  | "event_reminders_enabled"
  | "event_reminder_default_days"
  | "supper_club_enabled"
  | "supper_about_hosting"
  | "chat_enabled"
>;

// The group color is a chip background and a date tile, so it must carry
// legible text: white when the color is dark enough, Espresso when it is
// light enough. A color that can carry neither is rejected.
const WHITE = "#FFFFFF";
const ESPRESSO = "#2A211A";
const MIN_RATIO = 4.5;

export type GroupColorValidation =
  | { ok: true; color: string }
  | { ok: false; reason: string };

/** Write-path guard for the group color; HEX is the CSS-injection boundary. */
export function validateGroupColor(raw: unknown): GroupColorValidation {
  if (typeof raw !== "string" || !HEX.test(raw)) {
    return { ok: false, reason: "Use a 6-digit hex color such as #B85C38." };
  }
  const onWhite = contrastRatio(raw, WHITE);
  const onEspresso = contrastRatio(raw, ESPRESSO);
  if (onWhite < MIN_RATIO && onEspresso < MIN_RATIO) {
    return {
      ok: false,
      reason: `${raw} reads at ${onWhite.toFixed(2)}:1 under white text and ${onEspresso.toFixed(2)}:1 under dark text; 4.5:1 against one of them is required.`,
    };
  }
  return { ok: true, color: raw };
}

/**
 * The text color to lay over a validated group color: white where it reads
 * at 4.5:1, Espresso otherwise. Callers pass only colors that came through
 * validateGroupColor() or the HEX-gated membership loader.
 */
export function groupTextColor(color: string): string {
  return contrastRatio(color, WHITE) >= MIN_RATIO ? WHITE : ESPRESSO;
}
