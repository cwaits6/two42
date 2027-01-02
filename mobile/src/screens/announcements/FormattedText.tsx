import { Text as RNText, type TextStyle } from "react-native";

import { isListItem, type FormattedBlock } from "@/shared/announcementFormat";
import { fonts, type, type Color } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { TEXT_MAX_SCALE } from "@/ui/Text";

type Colors = ReturnType<typeof useColors>;

/** As far in as nested blocks are drawn, so deep ones keep room for their words. */
const INDENTS_MAX = 5;
const INDENT = 20;

export const indentOf = (block: FormattedBlock) => Math.min(block.depth, INDENTS_MAX) * INDENT;

/** How a block's text looks before any bold, italic or link, on the page and in the form. */
export function blockTextStyle(block: FormattedBlock, colors: Colors): TextStyle & { color: Color } {
  if (block.type === "heading") {
    return block.level === 3
      ? { ...type.heading, fontSize: 19, lineHeight: 25, color: colors.espresso }
      : { ...type.heading, fontSize: 23, lineHeight: 29, color: colors.clayText };
  }
  if (block.type === "quote") return { ...type.body, fontFamily: fonts.italic, color: colors.muted };
  return { ...type.body, color: colors.espresso };
}

/** What stands before a list item: a bullet, or its number. */
export function markerOf(block: FormattedBlock, number: number | undefined): string | null {
  if (!isListItem(block)) return null;
  return number === undefined ? "•" : `${number}.`;
}

/**
 * One block's text with its bold, italic and links, to go inside the text or the
 * text box that sets its size. `linkPress` answers what a tap on a link does; null
 * leaves the link as its words. Without `linkPress`, each link only looks like one.
 */
export function FormattedText({
  block,
  linkPress,
}: {
  block: FormattedBlock;
  linkPress?: (href: string, words: string) => (() => void) | null;
}) {
  const colors = useColors();
  const heading = block.type === "heading";
  // Neighboring runs of one link are one link to open, and to name when it can't be.
  const wordsOf = (at: number) => {
    const { href } = block.runs[at];
    let from = at;
    let to = at;
    while (from > 0 && block.runs[from - 1].href === href) from--;
    while (to < block.runs.length && block.runs[to].href === href) to++;
    return block.runs.slice(from, to).map((run) => run.text).join("");
  };
  return block.runs.map((run, i) => {
    const italic = run.italic || block.type === "quote";
    const press = run.href !== undefined && linkPress ? linkPress(run.href, wordsOf(i)) : null;
    const linked = run.href !== undefined && (!linkPress || press !== null);
    const fontFamily = heading
      ? run.italic
        ? fonts.displayItalic
        : fonts.display
      : run.bold
        ? italic
          ? fonts.semiboldItalic
          : fonts.semibold
        : italic
          ? fonts.italic
          : fonts.body;
    return (
      <RNText
        key={i}
        maxFontSizeMultiplier={TEXT_MAX_SCALE}
        style={[{ fontFamily }, linked && { color: colors.clayText, textDecorationLine: "underline" }]}
        {...(press && { accessibilityRole: "link" as const, onPress: press })}
      >
        {run.text}
      </RNText>
    );
  });
}
