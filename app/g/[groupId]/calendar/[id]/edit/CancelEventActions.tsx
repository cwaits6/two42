"use client";

import { useState } from "react";
import { CancelActionDialog } from "@/components/events/CancelActionDialog";
import { Button } from "@/components/ui/button";
import { cancelLabel, type CancelTarget } from "@/lib/events/cancelled";

/** What a host can still cancel from the edit page. */
export interface CancelChoices {
  /** The event's own row. */
  eventId: string;
  /** The church-zone day the date has in its series. */
  date: string;
  /** That date in words, by its own start. */
  dateLabel: string;
  targets: CancelTarget[];
}

export function CancelEventActions({ choices, onDone }: { choices: CancelChoices; onDone: () => void }) {
  const [asking, setAsking] = useState<CancelTarget | null>(null);
  // The question keeps its words while the dialog closes.
  const [asked, setAsked] = useState<CancelTarget>(choices.targets[0] ?? "event");
  return (
    <>
      {choices.targets.map((target) => (
        <Button
          key={target}
          type="button"
          size="lg"
          variant="outline"
          onClick={() => {
            setAsked(target);
            setAsking(target);
          }}
        >
          {cancelLabel(target)}
        </Button>
      ))}
      <CancelActionDialog
        action={asking && "cancel"}
        subject={{ eventId: choices.eventId, date: choices.date, target: asked }}
        dateLabel={choices.dateLabel}
        onClose={() => setAsking(null)}
        onDone={onDone}
      />
    </>
  );
}
