/**
 * For reads that report a part they couldn't bring as null: that part stays as it was shown. Only for
 * data in which null has no other meaning.
 */
export function keepUnread<T extends object>(shown: T, next: T): T {
  const merged = { ...next };
  for (const part of Object.keys(next) as (keyof T)[]) {
    if (next[part] === null) merged[part] = shown[part];
  }
  return merged;
}

/** The same for a read that is one such part. */
export const keepWhenUnread = <T>(shown: T, next: T): T => next ?? shown;
