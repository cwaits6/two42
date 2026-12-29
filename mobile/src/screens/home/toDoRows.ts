import type { ToDoItem } from "@/data/toDoItem";
import type { IconName } from "@/ui/Icon";

import type { HomeOpen } from "./groupHome";

export const TODO_ICONS: Record<ToDoItem["kind"], IconName> = {
  join: "personAdd",
  serving: "handRaised",
  announcement: "megaphone",
  "team-request": "personAdd",
};

/**
 * Where a To do row opens: the app's own Requests and team pages, with the Group tab's list beneath
 * them, and above Home the draft to publish, or the list of them when there are more.
 */
export function toDoTarget(row: ToDoItem, groupId: string): HomeOpen {
  switch (row.kind) {
    case "join":
      return { app: `/g/${groupId}/group/settings/requests`, anchored: true };
    case "serving":
    case "team-request": {
      const teamId = row.href.split("/serving/")[1];
      return { app: `/g/${groupId}/group/serving${teamId ? `/${teamId}` : ""}`, anchored: true };
    }
    case "announcement":
      return { app: `/g/${groupId}/announcements/${row.draftId ? `edit/${row.draftId}` : "drafts"}` };
  }
}
