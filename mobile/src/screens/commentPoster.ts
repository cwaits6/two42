import type { WriteResult } from "@/data/backend";
import type { NewPrayerComment, PrayerBoard, PrayerComment, Viewer } from "@/data/types";
import { backend } from "@/services";

/**
 * Posts a comment and adds it to the thread from the draft, as the web does, so a
 * stored comment never depends on a second read to appear.
 */
export function commentPoster(viewer: Viewer, groupId: string, updateData: (change: (board: PrayerBoard) => PrayerBoard) => void) {
  return async (requestId: string, comment: NewPrayerComment): Promise<WriteResult> => {
    const result = await backend.addPrayerComment(groupId, requestId, comment);
    if (!result.ok) return result;
    const added: PrayerComment = {
      id: result.id,
      request_id: requestId,
      body: comment.body,
      only_asker: comment.only_asker,
      hide_name: comment.hide_name,
      created_at: result.created_at,
      mine: true,
      can_delete: true,
      first_name: comment.hide_name ? null : viewer.firstName,
      last_name: comment.hide_name ? null : viewer.lastName,
      preferred_name: comment.hide_name ? null : viewer.preferredName,
      suffix: comment.hide_name ? null : viewer.suffix,
    };
    updateData((board) =>
      board.comments ? { ...board, comments: { ...board.comments, [requestId]: [...(board.comments[requestId] ?? []), added] } } : board,
    );
    return { ok: true };
  };
}
