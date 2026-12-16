"use client";

import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useReactionUsage } from "@/components/reactions/useReactionUsage";
import { reactionTotalLabel, rowChoices, type ReactionInUse } from "@/lib/reactions/mostUsed";

const EmojiPicker = lazy(() => import("@/components/reactions/EmojiPicker"));

// A picker that fails to download must not take the page with it.
class PickerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p role="alert" className="text-base text-foreground">
        The emoji list couldn&apos;t load. Reload the page and try again.
      </p>
    );
  }
}

/**
 * Six emoji that learn what the person uses most, the other emoji in use, and
 * + for the full list. It knows nothing of what is being reacted to.
 */
export function ReactionRow({
  tallies,
  personId,
  busy,
  onToggle,
}: {
  /** The emoji in use on this item. */
  tallies: ReactionInUse[];
  /** The signed-in person; their most-used emoji are kept on this device under it. */
  personId: string;
  /** A reaction is being saved; the row holds still until it returns. */
  busy: boolean;
  /** Adds the viewer's reaction, or removes it if they have one. Resolves true once this call saved a change. */
  onToggle: (emoji: string) => Promise<boolean>;
}) {
  const [picking, setPicking] = useState(false);
  const [listing, setListing] = useState(false);
  const { row, record } = useReactionUsage(personId);
  const total = reactionTotalLabel(tallies);

  async function toggle(emoji: string) {
    const adding = !tallies.some((t) => t.emoji === emoji && t.mine);
    // Only a reaction that was added and saved counts toward most used.
    if ((await onToggle(emoji)) && adding) record(emoji);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <ul aria-label="Reactions" className="flex flex-wrap items-center gap-2">
        {rowChoices(row, tallies).map(({ emoji, tally }) => (
          <li key={emoji}>
            <button
              type="button"
              disabled={busy}
              aria-pressed={tally?.mine ?? false}
              aria-label={
                tally
                  ? `${emoji} ${tally.count}, ${tally.mine ? "remove your reaction" : "add your reaction"}`
                  : `React with ${emoji}`
              }
              onClick={() => void toggle(emoji)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-border bg-background px-3 text-xl transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 aria-pressed:border-brand-primary aria-pressed:bg-brand-primary/10"
            >
              <span aria-hidden="true">{emoji}</span>
              {tally && (
                <span aria-hidden="true" className="text-base font-semibold text-foreground">
                  {tally.count}
                </span>
              )}
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            disabled={busy}
            aria-label="React with another emoji"
            onClick={() => setPicking(true)}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border bg-background text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            <Plus aria-hidden="true" className="size-5" />
          </button>
        </li>
      </ul>
      {total && (
        <Button variant="ghost" className="min-h-11 text-base" onClick={() => setListing(true)}>
          {total}
        </Button>
      )}

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>React with an emoji</DialogTitle>
            <DialogDescription className="sr-only">Search or scroll, then choose one.</DialogDescription>
          </DialogHeader>
          <PickerBoundary>
            <Suspense fallback={<p className="h-96 max-h-[calc(100dvh-8rem)] text-base text-muted-foreground">Loading…</p>}>
              <EmojiPicker
                onSelect={(emoji) => {
                  setPicking(false);
                  // Choosing one the viewer already used would remove it.
                  if (!tallies.some((t) => t.emoji === emoji && t.mine)) void toggle(emoji);
                }}
              />
            </Suspense>
          </PickerBoundary>
        </DialogContent>
      </Dialog>

      <Dialog open={listing} onOpenChange={setListing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reactions</DialogTitle>
            <DialogDescription className="sr-only">Who reacted, by emoji.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-[60vh] space-y-3 overflow-y-auto">
            {tallies.map((t) => (
              <li key={t.emoji} className="flex gap-3">
                <span className="text-2xl" aria-hidden="true">
                  {t.emoji}
                </span>
                <span className="text-base leading-relaxed text-foreground">
                  <span className="sr-only">{t.emoji}: </span>
                  {t.names.join(", ")}
                </span>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
