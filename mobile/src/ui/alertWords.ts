import { Dimensions, Platform } from "react-native";

/** The size of a dialog title's text, and the share of it an average letter takes up across. */
const TITLE_SIZE = 20;
const LETTER_WIDTH = 0.55;
/** What an upright phone's width loses to the space around a dialog and its title. */
const BESIDE_TITLE = 110;
const TITLE_LINES = 2;

function linesOf(text: string, perLine: number): number {
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/)) {
    const joined = used === 0 ? word.length : used + 1 + word.length;
    if (joined <= perLine) {
      used = joined;
      continue;
    }
    if (used > 0) lines += 1;
    lines += Math.ceil(word.length / perLine) - 1;
    used = word.length % perLine || perLine;
  }
  return lines;
}

/**
 * The title and message to give `Alert.alert`. Android cuts a title after two
 * lines, so a long name or large text would hide the end of a question. There
 * the title moves into the message, which wraps and scrolls, and `heading`, a
 * few words the page already uses, stands in its place.
 */
export function alertWords(title: string, message: string | undefined, heading: string): [string, string | undefined] {
  if (Platform.OS !== "android") return [title, message];
  const { width, height, fontScale } = Dimensions.get("window");
  const perLine = Math.max(1, Math.floor((Math.min(width, height) - BESIDE_TITLE) / (TITLE_SIZE * LETTER_WIDTH * fontScale)));
  if (linesOf(title, perLine) <= TITLE_LINES) return [title, message];
  return [heading, message ? `${title}\n\n${message}` : title];
}
