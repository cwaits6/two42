import type { Viewer } from "@/data/types";

/**
 * Whether first-time setup comes before everything else: an approved member
 * who hasn't finished it, the rule the web app sends people to setup by. A
 * person waiting for approval has no setup to do yet.
 */
export function needsSetup(viewer: Viewer | null): boolean {
  return !!viewer && viewer.role !== "pending" && !viewer.setupCompleted;
}
