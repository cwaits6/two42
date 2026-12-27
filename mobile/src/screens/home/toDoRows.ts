import type { TodoRow } from "@/shared/servingCards";
import type { IconName } from "@/ui/Icon";

import type { HomeOpen } from "./groupHome";

export const TODO_ICONS: Record<TodoRow["kind"], IconName> = {
  join: "personAdd",
  serving: "handRaised",
  announcement: "megaphone",
  "team-request": "personAdd",
};

/**
 * Where a To do row opens: the app's own Requests and team pages, with the Group tab's list beneath
 * them; drafts are published on the web, which the app's announcements don't list.
 */
export function toDoTarget(row: TodoRow, groupId: string): HomeOpen {
  switch (row.kind) {
    case "join":
      return { app: `/g/${groupId}/group/settings/requests`, anchored: true };
    case "serving":
    case "team-request": {
      const teamId = row.href.split("/serving/")[1];
      return teamId ? { app: `/g/${groupId}/group/serving/${teamId}`, anchored: true } : { web: row.href };
    }
    case "announcement":
      return { web: row.href };
  }
}
