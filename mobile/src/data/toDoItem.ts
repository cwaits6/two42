import type { DraftRow, TodoRow } from "@/shared/servingCards";

/** One row of Home's To do. `draftId` is the draft to open when only one waits; with more, the row opens the list of them. */
export type ToDoItem = TodoRow & { draftId?: string };

/** Names the draft on the announcements row when it stands for exactly one. */
export function withDraftId(rows: TodoRow[], drafts: readonly DraftRow[]): ToDoItem[] {
  if (drafts.length !== 1) return rows;
  return rows.map((row) => (row.kind === "announcement" ? { ...row, draftId: drafts[0].id } : row));
}
