import type { CSSProperties } from "react";

/** The parts of an event's page that may have nothing to show. */
interface EventParts {
  about: boolean;
  map: boolean;
  side: boolean;
  replies: boolean;
}

/**
 * The page's grid areas once it has more than one column: two equal ones, then
 * three whose last is the short side column. The reader's answer, or only its
 * buttons, is always beside the details. A part with nothing to show gets no
 * area, and its row goes to what is left. The last row beside the answer
 * stretches, so a tall answer leaves its extra height under that column and not
 * between its parts.
 */
export function eventAreas({ about, map, side, replies }: EventParts): CSSProperties {
  const left = ["details", ...(about ? ["about"] : []), ...(map ? ["map"] : [])];
  const below = replies && side ? ["replies", "side"] : replies ? ["replies", "replies"] : side ? ["side", "side"] : null;
  const pairs = [...left.map((part) => [part, "answer"]), ...(below ? [below] : [])];
  const sizes = [...left.map((_, i) => (i === left.length - 1 ? "1fr" : "auto")), ...(below ? ["auto"] : [])];
  const template = (columns: (pair: string[]) => string[]) => pairs.map((pair) => `"${columns(pair).join(" ")}"`).join(" ");
  return {
    "--areas-two": template((pair) => pair),
    // Below the answer the wide part takes the middle track too; beside the details, the answer does.
    "--areas-three": template(([first, last]) => [first, last === "answer" ? last : first, last]),
    "--rows": sizes.join(" "),
  } as CSSProperties;
}
