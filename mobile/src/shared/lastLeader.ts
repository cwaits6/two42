// Copied from lib/groups/lastLeader.ts in the web app; keep the two in step.
/** The SQLSTATE the database raises when a write would leave a group with no leader. */
export const LAST_LEADER = "GL001";

export const LAST_LEADER_MESSAGE = "A group needs at least one leader.";
