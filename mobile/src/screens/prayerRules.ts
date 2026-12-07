// Who sees which prayer action, and what search matches, as the web's prayer board decides them.
import type { PrayerAudience, PrayerTeam, PrayerWallRow } from "@/data/types";
import { prayerAuthorLabel } from "@/shared/prayer";

type Row = Pick<PrayerWallRow, "body" | "is_anonymous" | "first_name" | "last_name" | "preferred_name" | "suffix">;

/**
 * Matches the words in the request or the name it shows, ignoring case. An
 * anonymous request is found by "Anonymous", never by its author's name.
 */
export function matchesPrayerSearch(row: Row, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return row.body.toLowerCase().includes(q) || prayerAuthorLabel(row).toLowerCase().includes(q);
}

/** Only the author marks a request answered; a moderator never edits it. */
export function canMarkAnswered(row: Pick<PrayerWallRow, "mine">): boolean {
  return row.mine;
}

/** The author, or a moderator on a whole-group request: a prayer team request's lead moderates it through its comments only. */
export function canDeleteRequest(row: Pick<PrayerWallRow, "mine" | "can_moderate" | "audience">): boolean {
  return row.mine || (row.can_moderate && row.audience === "group");
}

/**
 * What New request sends: the audience only when the group has a prayer team,
 * and never anonymous to the team, which always sees who asked.
 */
export function prayerPost(
  anonymous: boolean,
  shareWith: PrayerAudience,
  team: PrayerTeam | null,
): { anonymous: boolean; shareWith?: PrayerAudience } {
  if (!team) return { anonymous };
  return { anonymous: anonymous && shareWith !== "prayer_team", shareWith };
}
