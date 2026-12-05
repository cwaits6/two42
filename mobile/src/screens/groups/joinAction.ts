import type { DiscoverableGroup, JoinRowState } from "@/shared/joining";

/** The trailing end of one row of Find a group: the member's standing in the group, or the one button that changes it. */
export type JoinAction =
  | { kind: "standing"; text: string }
  | { kind: "button"; label: "Join" | "Request to join"; primary: boolean };

const STANDING: Record<Exclude<JoinRowState, "join" | "request">, string> = {
  leads: "You lead this group",
  member: "You are a member",
  private: "Private · invite only",
  requested: "Request sent",
};

export function joinAction(state: JoinRowState): JoinAction {
  if (state === "join") return { kind: "button", label: "Join", primary: true };
  if (state === "request") return { kind: "button", label: "Request to join", primary: false };
  return { kind: "standing", text: STANDING[state] };
}

/** What the row's line of detail ends with: the standing, or the button's label for a row that is one button. */
export function joinActionText(state: JoinRowState): string {
  const action = joinAction(state);
  return action.kind === "button" ? action.label : action.text;
}

/** What the member is told once join_group() has answered. */
export function joinedMessage(outcome: "joined" | "requested", groupName: string): string {
  return outcome === "joined" ? `You joined ${groupName}.` : "Request sent.";
}

/** A row as join_group() has just left it, until the list is read again. */
export function joinedRow(row: DiscoverableGroup, outcome: "joined" | "requested"): DiscoverableGroup {
  return outcome === "joined"
    ? { ...row, viewer_role: "member", member_count: row.member_count + 1 }
    : { ...row, request_status: "pending" };
}
