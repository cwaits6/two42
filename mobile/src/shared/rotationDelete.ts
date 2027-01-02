// Copied from lib/supperClub/rotationDelete.ts in the web app; keep the two in step.
import type { RotationStatus } from "./supperLabels";
import type { SupperFormat } from "./supperShuffle";

// What deleting a rotation asks the leader first. Who is told follows the same
// rule as supper_rotation_delete(), which decides it at the moment of the delete.

/** The rows of a rotation the words are worked out from. */
export interface RotationDeleteRows {
  status: RotationStatus;
  format: SupperFormat;
  parties: { id: string; status: string }[];
  members: { party_id: string; profile_id: string }[];
  dates: { id: string; starts_at: string }[];
  tables: { id: string; rotation_date_id: string | null }[];
  seats: { table_id: string; party_id: string; left_at: string | null }[];
  suppers: { table_id: string; rotation_date_id: string; starts_at: string }[];
}

export type DeleteNotice = "signed_up" | "supper" | "waiting";

/** What each person in a party that hasn't withdrawn would be told, or null for nothing. */
export function deleteNotices(rows: RotationDeleteRows, now: Date): { profileId: string; notice: DeleteNotice | null }[] {
  const toCome = (startsAt: string) => new Date(startsAt) > now;
  const future = rows.suppers.filter((s) => toCome(s.starts_at));
  // A date is still to come while any of its suppers is, or, with none, while its own start is.
  const futureDates = rows.dates.filter((d) =>
    rows.suppers.some((s) => s.rotation_date_id === d.id)
      ? future.some((s) => s.rotation_date_id === d.id)
      : toCome(d.starts_at),
  );
  const noticeFor = (party: { id: string; status: string }): DeleteNotice | null => {
    if (rows.status === "open") return "signed_up";
    if (rows.status !== "published") return null;
    const tables = new Set(rows.seats.filter((s) => s.party_id === party.id && !s.left_at).map((s) => s.table_id));
    if (future.some((s) => tables.has(s.table_id))) return "supper";
    if (party.status === "waitlisted" || tables.size === 0) return "waiting";
    const seatedOn = new Set(rows.tables.filter((t) => tables.has(t.id)).map((t) => t.rotation_date_id));
    return rows.format === "new_tables" && futureDates.some((d) => !seatedOn.has(d.id)) ? "waiting" : null;
  };
  return rows.parties
    .filter((p) => p.status !== "withdrawn")
    .flatMap((p) => {
      const notice = noticeFor(p);
      return rows.members.filter((m) => m.party_id === p.id).map((m) => ({ profileId: m.profile_id, notice }));
    });
}

const FINAL = "This can't be undone.";
const HELD = "sign-ups, tables, suppers, replies and what people said they'd bring";

function whoIsTold(people: { profileId: string; notice: DeleteNotice | null }[], deleterId: string): string {
  const others = people.filter((p) => p.profileId !== deleterId);
  const supper = others.some((p) => p.notice === "supper");
  const waiting = others.some((p) => p.notice === "waiting");
  if (supper && waiting) return "Everyone with a supper still to come, or waiting for a table, is told it's off.";
  if (supper) return "Everyone with a supper still to come is told it's off.";
  if (waiting) return "Everyone waiting for a table is told it's off.";
  return people.some((p) => p.notice)
    ? "Nobody else has a supper still to come or is waiting for a table, so nobody is told."
    : "No suppers are still to come, so nobody is told.";
}

/** The text of "Delete this rotation?", for the person deleting it. */
export function rotationDeleteText(rows: RotationDeleteRows, deleterId: string, now: Date): string {
  const people = deleteNotices(rows, now);
  const n = people.length;
  switch (rows.status) {
    case "draft":
      return `Its dates go with it. Nobody is told. ${FINAL}`;
    case "open":
      if (n === 0) return `Nobody has signed up. Its dates go with it, and nobody is told. ${FINAL}`;
      if (people.every((p) => p.profileId === deleterId)) {
        return `Only you are signed up. The dates and your sign-up go with it, and nobody is told. ${FINAL}`;
      }
      return `${n === 1 ? "1 person is" : `${n} people are`} signed up. The dates and sign-ups go with it, and the people signed up are told it's off. ${FINAL}`;
    case "published":
      if (n === 0) return `Nobody is signed up. The dates, tables and suppers go with it, and nobody is told. ${FINAL}`;
      return `${n === 1 ? "1 person is" : `${n} people are`} signed up. The dates, ${HELD} go with it. ${whoIsTold(people, deleterId)} ${FINAL}`;
    case "ended":
      if (n === 0) return `Nobody signed up. The dates go with it, and nobody is told. ${FINAL}`;
      return `${n === 1 ? "1 person" : `${n} people`} signed up. The dates, ${HELD} go with it, and members no longer see their past suppers. Nobody is told. ${FINAL}`;
  }
}
