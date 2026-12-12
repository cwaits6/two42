/** Where a new label's color starts, as on the web. */
export const DEFAULT_LABEL_COLOR = "#B85C38";

/** The picker's color as the web's color field gives it, "#rrggbb"; null for anything else. */
export function pickedColor(value: string): string | null {
  const match = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(value.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

/** The colors offered on Android, which has no system color well, until it gets a picker of its own. */
export const COLOR_CHOICES = [
  { name: "Clay", value: "#b85c38" },
  { name: "Marigold", value: "#e8a33d" },
  { name: "Green", value: "#2f7d5b" },
  { name: "Teal", value: "#2a7f86" },
  { name: "Blue", value: "#2e6f9e" },
  { name: "Purple", value: "#6b4fa0" },
  { name: "Berry", value: "#a13d63" },
  { name: "Slate", value: "#5b6470" },
] as const;
