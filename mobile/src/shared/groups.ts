// groupColor and HEX from lib/groups/calendar.ts and lib/contrast.ts, and
// groupInitials from lib/groups/active.ts, in the web app; keep them in step.

export const GROUP_DEFAULT_COLOR = "#B85C38";

const HEX = /^#[0-9a-fA-F]{6}$/;

/** A calendar colour as it may be drawn: the colour when it is plain hex, otherwise the default. */
export function colorOrDefault(color: string | null | undefined): string {
  return color && HEX.test(color) ? color : GROUP_DEFAULT_COLOR;
}

/** First letters of the first two words, upper-cased. */
export function groupInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");
}
