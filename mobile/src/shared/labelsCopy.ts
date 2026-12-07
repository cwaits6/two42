// Copied from app/g/[groupId]/settings/labels/LabelsManager.tsx in the web app; keep the two in step.
export const UNIQUE_VIOLATION = "23505";
export const DUPLICATE_NAME = "A label with that name already exists. Enter a different name.";

export function memberCountText(n: number): string {
  return `${n} member${n === 1 ? "" : "s"}`;
}
