import { ReadError } from "@/data/backend";
import type { PrayerWallRow, Viewer } from "@/data/types";
import { logError } from "@/log";
import { backend } from "@/services";
import type { Loaded } from "@/shared/useLoad";

/**
 * Home's prayer section reports its own failure, as the web Home does, so a prayer
 * read that fails never takes the group's events and announcements with it.
 */
export async function readHomePrayer(viewer: Viewer, groupId: string): Promise<Exclude<Loaded<PrayerWallRow[]>, { status: "loading" }>> {
  try {
    return { status: "ready", data: await backend.prayerWall(viewer, groupId) };
  } catch (error) {
    const reference = error instanceof ReadError ? error.reference : logError("Home prayer read failed", error, { route: "/g/[groupId]" });
    return { status: "failed", reference };
  }
}
