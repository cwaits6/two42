import { failureMessage } from "@/lib/errorCopy";
import type { PaperList } from "@/lib/events/attendeeList/paper";

export const DOWNLOAD_LIST = "Download attendee list";
export const PRINT_LIST = "Print attendee list";
export const MAKING_LIST = "Making the list…";

/** The event the page shows, a date's own row or the series, and the day its answers are kept under. */
export interface ListedDate {
  groupId: string;
  eventId: string;
  date: string;
}

export type ListAnswer<T> = { ok: true; value: T } | { ok: false; message: string };

const failed = (failure?: number | "network"): { ok: false; message: string } => ({
  ok: false,
  message: failureMessage("make the attendee list", failure),
});

export const LIST_FAILED = failed().message;

export function attendeeListPath({ groupId, eventId, date }: ListedDate, as?: "print"): string {
  const path = `/api/groups/${encodeURIComponent(groupId)}/events/${encodeURIComponent(eventId)}/attendee-list`;
  return `${path}?date=${encodeURIComponent(date)}${as ? `&as=${as}` : ""}`;
}

async function answerOf<T>(path: string, type: string, take: (response: Response) => Promise<T>): Promise<ListAnswer<T>> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store" });
  } catch {
    return failed("network");
  }
  if (response.status !== 200) return failed(response.status);
  // A signed-out request is sent on to the sign-in page, which answers 200.
  if (!response.headers.get("Content-Type")?.startsWith(type)) return failed(401);
  try {
    return { ok: true, value: await take(response) };
  } catch {
    // The connection dropped part way through the answer.
    return failed("network");
  }
}

/** The CSV as it was sent: read as text, it would lose the mark Excel reads its accents by. */
export function readAttendeeFile(of: ListedDate): Promise<ListAnswer<{ file: Blob; name: string }>> {
  return answerOf(attendeeListPath(of), "text/csv", async (response) => ({
    file: await response.blob(),
    name:
      /filename="([a-z0-9-]+\.csv)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ??
      `attendee-list-${of.date}.csv`,
  }));
}

export async function readAttendeePaper(of: ListedDate): Promise<ListAnswer<PaperList>> {
  const answer = await answerOf(attendeeListPath(of, "print"), "application/json", (response) => response.json());
  if (!answer.ok) return answer;
  const list = (answer.value as { list?: PaperList } | null)?.list;
  return list && Array.isArray(list.lists) ? { ok: true, value: list } : failed();
}

/** Hands a file to the browser's own downloads. */
export function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers read the address after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
