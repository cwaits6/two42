"use client";

import { EmojiPicker as Picker } from "frimousse";

/** The full emoji list with search. Loaded only once someone opens it. */
export default function EmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  return (
    <Picker.Root
      // Seven 44px targets fit a 390px screen inside the dialog.
      columns={7}
      emojibaseUrl="/emoji-data"
      onEmojiSelect={({ emoji }) => onSelect(emoji)}
      // The cap keeps the dialog's title and close button on a short landscape screen.
      className="flex h-96 max-h-[calc(100dvh-8rem)] w-full flex-col"
    >
      <Picker.Search
        aria-label="Search emoji"
        placeholder="Search emoji"
        className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Picker.Viewport className="mt-2 flex-1 outline-none">
        <Picker.Loading className="flex h-full items-center justify-center text-base text-muted-foreground">
          Loading…
        </Picker.Loading>
        <Picker.Empty className="flex h-full items-center justify-center text-base text-muted-foreground">
          No emoji found.
        </Picker.Empty>
        <Picker.List
          className="select-none pb-2"
          components={{
            CategoryHeader: ({ category, ...props }) => (
              <div className="bg-background px-1 pb-1 pt-3 text-sm font-semibold text-muted-foreground" {...props}>
                {category.label}
              </div>
            ),
            Row: ({ children, ...props }) => (
              <div className="justify-between" {...props}>
                {children}
              </div>
            ),
            Emoji: ({ emoji, ...props }) => (
              <button
                className="flex size-11 items-center justify-center rounded-lg text-2xl data-[active]:bg-muted"
                {...props}
              >
                {emoji.emoji}
              </button>
            ),
          }}
        />
      </Picker.Viewport>
    </Picker.Root>
  );
}
