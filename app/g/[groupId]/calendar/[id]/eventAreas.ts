import type { CSSProperties } from "react";

/** The parts of an event's page that may have nothing to show. */
interface EventParts {
  about: boolean;
  map: boolean;
  /** The reader's answer or the Join block; "Add to calendar" is always there. */
  answer: boolean;
  side: boolean;
  replies: boolean;
}

/**
 * The wide page's grid areas over three columns, whose last is the short side
 * column. A part with nothing to show gets no area, and its row goes to what is
 * left. The last row beside the answer stretches, so a tall answer leaves its
 * extra height under that column and not between its parts.
 */
export function eventAreas({ about, map, answer, side, replies }: EventParts): CSSProperties {
  const left = ["details", ...(about ? ["about"] : []), ...(map ? ["map"] : [])];
  const rows = answer
    ? left.map((part) => `${part} answer answer`)
    : [...left.map((part) => `${part} ${part} ${part}`), "answer answer answer"];
  const sizes = rows.map((_, i) => (answer && i === rows.length - 1 ? "1fr" : "auto"));
  if (replies && side) rows.push("replies replies side");
  else if (replies) rows.push("replies replies replies");
  else if (side) rows.push("side side side");
  if (replies || side) sizes.push("auto");
  return { "--areas": rows.map((row) => `"${row}"`).join(" "), "--rows": sizes.join(" ") } as CSSProperties;
}
