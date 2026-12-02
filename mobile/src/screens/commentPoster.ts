import type { WriteResult } from "@/data/backend";
import type { NewPrayerComment } from "@/data/types";
import { backend } from "@/services";

/** Posts a comment, then reads the wall again: only the web app can open the comment's text. */
export function commentPoster(groupId: string, refresh: () => void) {
  return async (requestId: string, comment: NewPrayerComment): Promise<WriteResult> => {
    const result = await backend.addPrayerComment(groupId, requestId, comment);
    if (result.ok) refresh();
    return result;
  };
}
