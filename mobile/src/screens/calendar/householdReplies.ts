import type { ReplySummary, RsvpStatus } from "@/data/types";
import { savedOnceCleared, type SavedDetails } from "@/shared/answerDetails";
import { goingOnceSaved, settledCounts, type AnswerCounts } from "@/shared/headCounts";

/** What each person the member can answer for has answered. The member's own is `mine`. */
export function heldStatuses(replies: ReplySummary, viewerId: string): Record<string, RsvpStatus | null> {
  return { ...Object.fromEntries(replies.household.map((p) => [p.id, p.status])), [viewerId]: replies.mine };
}

/** Who in the household counts as a kid. */
export function kidsOf(replies: ReplySummary): string[] {
  return replies.household.filter((p) => p.relationship === "child").map((p) => p.id);
}

/**
 * The replies to a date with no spot limit as they stand once each of `ids` holds `next`: their answers, the names under Who's coming,
 * every count and the household's own head counts, `counts` when they were saved with it, and what the member
 * said, `own` when it was saved with it. The date's totals, the households' sets and what a host sees of
 * everyone are only ever read.
 */
export function withHouseholdReply(
  replies: ReplySummary,
  viewerId: string,
  ids: readonly string[],
  next: RsvpStatus | null,
  counts?: Partial<AnswerCounts>,
  own?: SavedDetails,
): ReplySummary {
  const held = heldStatuses(replies, viewerId);
  // A read of a closed date lists nobody else, and may already count the save: theirs is left as read.
  const changed = ids.filter((id) => id in held);
  // Counted from what each person holds now: a refresh can land the saved answer first.
  const count = (status: RsvpStatus | null, n: number) =>
    changed.reduce((total, id) => total + Number(next === status) - Number(held[id] === status), n);
  const answered = replies.household.filter((p) => changed.includes(p.id));
  const names = (status: RsvpStatus | null, people: ReplySummary["goingNames"] = []) => [
    ...people.filter((p) => !p.id || !changed.includes(p.id)),
    ...(next === status ? answered.map(({ status: _, ...person }) => person) : []),
  ];
  const { host, namesHidden } = replies;
  const after = goingOnceSaved(held, kidsOf(replies), changed, next);
  const said = (saved: SavedDetails): SavedDetails => {
    if (next === null) {
      const anyone = Object.entries(held).some(([id, status]) => status && !ids.includes(id));
      return savedOnceCleared(saved, ids, viewerId, { anyone, going: after.going > 0 });
    }
    return after.going > 0 ? (own ?? saved) : { ...(own ?? saved), others: {} };
  };
  return {
    host: host && {
      no: count("no", host.no),
      noReply: count(null, host.noReply),
      noNames: names("no", host.noNames),
      noReplyNames: names(null, host.noReplyNames),
    },
    namesHidden,
    going: count("yes", replies.going),
    maybe: count("maybe", replies.maybe),
    goingNames: namesHidden ? [] : names("yes", replies.goingNames),
    maybeNames: namesHidden ? [] : names("maybe", replies.maybeNames),
    mine: ids.includes(viewerId) ? next : replies.mine,
    ...(replies.spots ? { spots: replies.spots } : {}),
    // An answer to the date itself is the person's own from here on.
    ...(replies.fromSeriesIds ? { fromSeriesIds: replies.fromSeriesIds.filter((id) => !ids.includes(id)) } : {}),
    ...(replies.everyDate ? { everyDate: replies.everyDate } : {}),
    household: replies.household.map((p) => (ids.includes(p.id) ? { ...p, status: next } : p)),
    ...(replies.details ? { details: { ...replies.details, own: said(replies.details.own) } } : {}),
    ...(replies.headCounts
      ? {
          headCounts: {
            ...replies.headCounts,
            own: settledCounts({ ...replies.headCounts.own, ...counts }, after.going, after.kids),
          },
        }
      : {}),
  };
}
