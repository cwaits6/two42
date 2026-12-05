// Copied from app/g/[groupId]/about/edit/aboutChanges.ts in the web app; keep the two in step.
export type LeaderEntry = { profile_id: string; title: string; bio: string };

/** A field left out stays as saved; a blank one is cleared. */
export type LeaderEdit = { profile_id: string; title?: string; bio?: string };

/**
 * Only what this leader changed, so a Save never undoes another leader's edit
 * or removal. `added` and `edited` stay apart so that editing an entry someone
 * else removed cannot bring it back. `order` is the whole page order, present
 * only when this leader changed it, and is required once anyone is added.
 */
export type LeaderChanges = {
  added: LeaderEntry[];
  edited: LeaderEdit[];
  removed: string[];
  order?: string[];
};

/**
 * What one Save writes, from the About editor or Group details. A section is
 * present only when it changed, so a Save never rewrites a section this leader
 * did not touch. Applying the same
 * changes twice lands in the same state, so a retry after a partial failure
 * is safe.
 */
export type AboutChanges = {
  summary?: string;
  color?: string;
  leaders?: LeaderChanges;
};

function sameLeaders(a: LeaderEntry[], b: LeaderEntry[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (entry, i) =>
        entry.profile_id === b[i].profile_id && entry.title === b[i].title && entry.bio === b[i].bio,
    )
  );
}

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function leaderChanges(saved: LeaderEntry[], draft: LeaderEntry[]): LeaderChanges {
  const before = new Map(saved.map((l) => [l.profile_id, l]));
  const draftIds = draft.map((l) => l.profile_id);
  const kept = new Set(draftIds);
  const keptIds = saved.map((l) => l.profile_id).filter((id) => kept.has(id));
  const changes: LeaderChanges = {
    added: draft.filter((l) => !before.has(l.profile_id)),
    edited: draft.flatMap((l) => {
      const was = before.get(l.profile_id);
      if (!was || (was.title === l.title && was.bio === l.bio)) return [];
      return [
        {
          profile_id: l.profile_id,
          ...(was.title !== l.title && { title: l.title }),
          ...(was.bio !== l.bio && { bio: l.bio }),
        },
      ];
    }),
    removed: saved.map((l) => l.profile_id).filter((id) => !kept.has(id)),
  };
  if (!sameIds(keptIds, draftIds)) changes.order = draftIds;
  return changes;
}

/** The sections that differ from what is saved. `summary` is passed only once the editor has been edited. */
export function aboutChanges(
  saved: LeaderEntry[],
  draft: LeaderEntry[],
  summary: string | null,
): AboutChanges {
  const changes: AboutChanges = {};
  if (summary !== null) changes.summary = summary;
  if (!sameLeaders(saved, draft)) changes.leaders = leaderChanges(saved, draft);
  return changes;
}

export function hasChanges(changes: AboutChanges): boolean {
  return Object.keys(changes).length > 0;
}
