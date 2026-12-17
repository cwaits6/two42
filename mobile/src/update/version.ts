const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

export function parse(version: unknown): [number, number, number] | null {
  const match = typeof version === "string" ? VERSION.exec(version) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/**
 * True only when both are plain x.y.z versions and the installed one is the
 * older. Anything unreadable counts as supported, so a bad value on either
 * side never locks the app.
 */
export function isBelowMinimum(installed: unknown, minimum: unknown): boolean {
  const have = parse(installed);
  const need = parse(minimum);
  if (!have || !need) return false;
  for (let i = 0; i < 3; i += 1) {
    if (have[i] !== need[i]) return have[i] < need[i];
  }
  return false;
}
