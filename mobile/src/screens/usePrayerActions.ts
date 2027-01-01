import { useState } from "react";
import { Alert } from "react-native";

import type { PrayerBoard, PrayerComment, PrayerWallRow } from "@/data/types";
import { backend } from "@/services";
import { alertWords } from "@/ui/alertWords";

type Update = (change: (board: PrayerBoard) => PrayerBoard) => void;

const ask = (title: string, message: string, action: string, onConfirm: () => void) =>
  Alert.alert(...alertWords(title, message, action), [
    { text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: onConfirm },
  ], { cancelable: true });

/**
 * Mark answered, Delete request and a comment's Delete, with the web's
 * confirmations. Each write goes through the web's prayer routes, which decide
 * who may; the screens only offer what the rows say the viewer can do.
 */
export function usePrayerActions(groupId: string, updateData: Update) {
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());

  const setBusy = (id: string, busy: boolean) =>
    setSaving((ids) => {
      const next = new Set(ids);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });

  const patch = (id: string, answered: boolean) =>
    updateData((board) => ({
      ...board,
      requests: board.requests.map((row) => (row.id === id ? { ...row, is_answered: answered } : row)),
    }));

  async function toggleAnswered(request: PrayerWallRow) {
    if (saving.has(request.id)) return;
    const answered = !request.is_answered;
    setBusy(request.id, true);
    patch(request.id, answered);
    const result = await backend.setPrayerAnswered(groupId, request.id, answered);
    setBusy(request.id, false);
    // Applied again on success: a refresh the first patch restarted may have read the old status.
    patch(request.id, result.ok ? answered : !answered);
    if (!result.ok) Alert.alert("Not saved", result.message, undefined, { cancelable: true });
  }

  /** `onDeleted` runs once the request is gone, to leave its page. */
  function deleteRequest(request: PrayerWallRow, onDeleted?: () => void) {
    ask("Delete this request?", "It’s gone for good, for you and for everyone in the group.", "Delete request", () => {
      void backend.deletePrayerRequest(groupId, request.id).then((result) => {
        if (!result.ok) {
          Alert.alert("Not deleted", result.message, undefined, { cancelable: true });
          return;
        }
        updateData((board) => {
          const comments = board.comments && { ...board.comments };
          if (comments) delete comments[request.id];
          return { requests: board.requests.filter((row) => row.id !== request.id), comments };
        });
        onDeleted?.();
      });
    });
  }

  function deleteComment(comment: PrayerComment) {
    ask("Delete this comment?", "It’s gone for good, for you and for everyone who could see it.", "Delete comment", () => {
      void backend.deletePrayerComment(groupId, comment.request_id, comment.id).then((result) => {
        if (!result.ok) {
          Alert.alert("Not deleted", result.message, undefined, { cancelable: true });
          return;
        }
        updateData((board) => {
          if (!board.comments) return board;
          const thread = (board.comments[comment.request_id] ?? []).filter((c) => c.id !== comment.id);
          return { ...board, comments: { ...board.comments, [comment.request_id]: thread } };
        });
      });
    });
  }

  return { savingAnswered: (id: string) => saving.has(id), toggleAnswered, deleteRequest, deleteComment };
}
