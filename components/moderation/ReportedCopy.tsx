import type { ReactNode } from "react";

/** The copy card: what was reported, who wrote it when they are named, and where it was posted. */
export function ReportedCopy({
  where,
  writer,
  text,
  children,
  testId,
}: {
  /** Left out where the page around the card already says it. */
  where?: string;
  writer?: string | null;
  text?: string | null;
  /** A photo, or a line saying the text isn't available. */
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted px-4 py-3" data-testid={testId}>
      {where && <p className="text-base text-muted-foreground">{where}</p>}
      {writer && <p className="text-base font-semibold text-foreground">{writer}</p>}
      {text && <p className="whitespace-pre-wrap break-words text-lg text-foreground">{text}</p>}
      {children}
    </div>
  );
}
