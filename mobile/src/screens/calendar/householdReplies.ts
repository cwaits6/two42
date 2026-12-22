import type { ReplySummary, RsvpStatus } from "@/data/types";

/** What each person the member can answer for has answered. The member's own is `mine`. */
export function heldStatuses(replies: ReplySummary, viewerId: string): Record<string, RsvpStatus | null> {
  return { ...Object.fromEntries(replies.household.map((p) => [p.id, p.status])), [viewerId]: replies.mine };
}

/** The replies as they stand once each of `ids` holds `next`: their answers, the names under Who's coming and every count. */
export function withHouseholdReply(
  replies: ReplySummary,
  viewerId: string,
  ids: readonly string[],
  next: RsvpStatus | null,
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
    household: replies.household.map((p) => (ids.includes(p.id) ? { ...p, status: next } : p)),
  };
}
