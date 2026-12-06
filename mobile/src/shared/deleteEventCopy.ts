// Copied from app/g/[groupId]/calendar/[id]/edit/DeleteEventDialog.tsx in the web app; keep the two in step.

export function everyDateText(upcomingCount: number | null): string {
  if (upcomingCount === null) {
    return "This deletes every date of this repeating event, which has no end date.";
  }
  if (upcomingCount === 0) {
    return "This deletes every date of this repeating event. None are still to come.";
  }
  const dates = upcomingCount === 1 ? "date" : "dates";
  return `This deletes every date of this repeating event, including ${upcomingCount} ${dates} still to come.`;
}
