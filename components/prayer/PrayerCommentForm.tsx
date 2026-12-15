"use client";

import { useId, useState } from "react";
import { EyeOff, Lock } from "lucide-react";
import { CommentForm } from "@/components/comments/CommentForm";
import { SwitchRow } from "@/components/prayer/SwitchRow";
import { COMMENT_TEXT_MAX, type NewPrayerComment } from "@/lib/prayer/comments";

export function PrayerCommentForm({
  askerLabel,
  ownRequest,
  ownAnonymousRequest,
  onPost,
  onCancel,
}: {
  /** Who "only the person who asked" means on this request, as the viewer may see it. */
  askerLabel: string;
  /** A private comment on the viewer's own request would reach no one else, so the choice is not offered. */
  ownRequest: boolean;
  /** The viewer asked anonymously: a named reply would reveal who asked, so the name starts hidden. */
  ownAnonymousRequest: boolean;
  onPost: (draft: NewPrayerComment) => Promise<boolean>;
  onCancel: () => void;
}) {
  const id = useId();
  const [onlyAsker, setOnlyAsker] = useState(false);
  const [hideName, setHideName] = useState(ownAnonymousRequest);

  return (
    <CommentForm
      max={COMMENT_TEXT_MAX}
      onPost={async (body) => {
        const ok = await onPost({ body, only_asker: !ownRequest && onlyAsker, hide_name: hideName });
        if (ok) {
          setOnlyAsker(false);
          setHideName(ownAnonymousRequest);
        }
        return ok;
      }}
      onCancel={onCancel}
      extras={(submitting) => (
        <>
          {!ownRequest && (
            <SwitchRow
              id={`${id}-only-asker`}
              on={onlyAsker}
              onToggle={setOnlyAsker}
              disabled={submitting}
              title={`Only ${askerLabel} can see this`}
              sub="Others in the group won't see your comment."
              icon={<Lock className="h-4 w-4" aria-hidden="true" />}
            />
          )}
          <SwitchRow
            id={`${id}-hide-name`}
            on={hideName}
            onToggle={setHideName}
            disabled={submitting}
            title="Hide my name"
            sub={
              ownAnonymousRequest
                ? "Your request is anonymous. Turn this off and your name shows on this comment."
                : "Your comment shows as Anonymous to everyone."
            }
            icon={<EyeOff className="h-4 w-4" aria-hidden="true" />}
          />
        </>
      )}
    />
  );
}
