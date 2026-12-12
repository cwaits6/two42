"use client";

import { useState, type ReactNode } from "react";
import { MessageCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface ThreadComment {
  id: string;
  /** The writer as the viewer may see them. */
  writer: string;
  mine: boolean;
  /** When it was written, already worded for display. */
  time: string;
  body: string;
  /** Further badges after You, such as Private. */
  badges?: ReactNode;
  /** The buttons under the comment; none when the viewer may do nothing to it. */
  actions?: ReactNode;
  /** Shown in place of the comment while the viewer edits it. */
  editor?: ReactNode;
}

export function CommentThread({
  comments,
  form,
  className = "mt-4 border-t border-border pt-3",
}: {
  /** Null when the comments couldn't be read: none are shown and none can be added. */
  comments: ThreadComment[] | null;
  /** The form for a new comment; call `close` once it is posted or cancelled. */
  form: (close: () => void) => ReactNode;
  className?: string;
}) {
  const [writing, setWriting] = useState(false);

  if (comments === null) {
    return <p className={`${className} text-base text-muted-foreground`}>Comments couldn&apos;t load.</p>;
  }

  return (
    <section aria-label="Comments" className={className}>
      {comments.length > 0 && (
        <ul className="space-y-3">
          {comments.map((c) => (
            <li key={c.id} className="rounded-xl bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold text-foreground">{c.writer}</span>
                {c.mine && <Badge variant="secondary">You</Badge>}
                {c.badges}
                <span className="text-sm text-muted-foreground">{c.time}</span>
              </div>
              {c.editor || (
                <>
                  <p className="mt-1 whitespace-pre-wrap text-base leading-relaxed text-foreground">{c.body}</p>
                  {c.actions && <div className="mt-2 flex flex-wrap justify-end gap-2">{c.actions}</div>}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {writing ? (
        form(() => setWriting(false))
      ) : (
        <Button variant="secondary" className={comments.length > 0 ? "mt-3" : undefined} onClick={() => setWriting(true)}>
          <MessageCircle aria-hidden="true" />
          Comment
        </Button>
      )}
    </section>
  );
}
