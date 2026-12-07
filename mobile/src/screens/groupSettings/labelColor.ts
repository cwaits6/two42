/** Where a new label's color starts, as on the web. */
export const DEFAULT_LABEL_COLOR = "#B85C38";

/** The picker's color as the web's color field gives it, "#rrggbb"; null for anything else. */
export function pickedColor(value: string): string | null {
  const match = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(value.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}
