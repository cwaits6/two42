import type { LeaderEntry } from "@/shared/aboutChanges";

const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * Moves an edit of the Leadership list onto the list as stored now, after a Save that may have
 * landed in part. Only what this edit changed against `base` stays a change: fields, entries and
 * order another leader changed meanwhile are taken as stored, and entries this edit never saw are
 * left out of both lists so a Save cannot touch them. An entry edited here that another leader
 * removed stays in the baseline, so the next Save reports the conflict instead of restoring it.
 * `removedHere` is what the failed Save asked to remove: someone added back after that is an addition.
 */
export function rebaseLeaders(
  base: LeaderEntry[],
  draft: LeaderEntry[],
  stored: LeaderEntry[],
  removedHere: string[],
): { saved: LeaderEntry[]; leaders: LeaderEntry[] } {
  const was = new Map(base.map((l) => [l.profile_id, l]));
  const now = new Map(stored.map((l) => [l.profile_id, l]));
  const removed = new Set(removedHere);
  const conflicts: LeaderEntry[] = [];

  let leaders = draft.flatMap((entry): LeaderEntry[] => {
    const before = was.get(entry.profile_id);
    const current = now.get(entry.profile_id);
    if (current && before) {
      return [
        {
          profile_id: entry.profile_id,
          title: entry.title === before.title ? current.title : entry.title,
          bio: entry.bio === before.bio ? current.bio : entry.bio,
        },
      ];
    }
    if (current) return [{ profile_id: entry.profile_id, title: entry.title || current.title, bio: entry.bio || current.bio }];
    if (!before || removed.has(entry.profile_id)) return [entry];
    if (entry.title === before.title && entry.bio === before.bio) return [];
    conflicts.push(before);
    return [entry];
  });

  const known = new Set([...base, ...draft].map((l) => l.profile_id));
  const saved = [...stored.filter((l) => known.has(l.profile_id)), ...conflicts];

  // Without a reorder here, the entries already saved take the stored order; additions keep their places.
  const inBase = (ids: string[]) => ids.filter((id) => was.has(id));
  if (sameOrder(inBase(base.map((l) => l.profile_id)), inBase(draft.map((l) => l.profile_id)))) {
    const position = new Map(saved.map((l, i) => [l.profile_id, i]));
    const ordered = leaders.filter((l) => position.has(l.profile_id)).sort((a, b) => position.get(a.profile_id)! - position.get(b.profile_id)!);
    let next = 0;
    leaders = leaders.map((l) => (position.has(l.profile_id) ? ordered[next++] : l));
  }
  return { saved, leaders };
}
