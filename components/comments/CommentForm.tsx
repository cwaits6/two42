"use client";

import { useId, useState, type ReactNode } from "react";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const COMMENT_NEAR_LIMIT = 50;

export function CommentForm({
  max,
  initialBody = "",
  label = "Add a comment",
  submitLabel = "Post comment",
  submittingLabel = "Posting…",
  extras,
  onPost,
  onCancel,
}: {
  /** The most the text may hold, in code points. */
  max: number;
  /** The text to start from when editing. */
  initialBody?: string;
  label?: string;
  submitLabel?: string;
  submittingLabel?: string;
  /** Further choices shown under the text, told whether a post is under way. */
  extras?: (submitting: boolean) => ReactNode;
  /** Resolves true once the comment is saved; the text is kept otherwise. */
  onPost: (body: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const id = useId();
  const [body, setBody] = useState(initialBody);
  const [submitting, setSubmitting] = useState(false);

  // Counted in code points, as the server counts them; a native maxLength counts UTF-16 units.
  const left = max - [...body].length;
  const canPost = body.trim().length > 0 && left >= 0 && !submitting;

  const submit = async () => {
    if (!canPost) return;
    setSubmitting(true);
    let ok = false;
    try {
      ok = await onPost(body.trim());
    } finally {
      setSubmitting(false);
    }
    if (ok) setBody("");
  };

  return (
    <div className="mt-3 space-y-2">
      <label htmlFor={`${id}-text`} className="block text-base font-semibold text-foreground">
        {label}
      </label>
      <Textarea
        id={`${id}-text`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        readOnly={submitting}
        className="bg-background text-base"
        aria-invalid={left < 0 || undefined}
        aria-describedby={left <= COMMENT_NEAR_LIMIT ? `${id}-left` : undefined}
      />
      {left <= COMMENT_NEAR_LIMIT && (
        <p id={`${id}-left`} className={left < 0 ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {left === 1
            ? "1 character left"
            : left >= 0
              ? `${left} characters left`
              : left === -1
                ? "1 character over the limit"
                : `${-left} characters over the limit`}
        </p>
      )}
      {extras?.(submitting)}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        {/* A post that lands after Cancel would close a newer draft, so the form holds still until it returns. */}
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="button" onClick={submit} disabled={!canPost} className="font-semibold">
          <MessageCircle aria-hidden="true" />
          {submitting ? submittingLabel : submitLabel}
        </Button>
      </div>
    </div>
  );
}
