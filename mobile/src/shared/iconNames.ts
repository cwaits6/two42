// Copied from app/g/[groupId]/settings/teams/IconPicker.tsx in the web app; keep the two in step.

export function prettyName(name: string): string {
  return name
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
