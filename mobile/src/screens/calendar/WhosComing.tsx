import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { ReplySummary, Viewer } from "@/data/types";
import { othersChoiceLines } from "@/shared/answerDetails";
import { ATTENDEE_LISTS, countLine, type AttendeeListKey } from "@/shared/attendees";
import { byLastName } from "@/shared/coHosts";
import {
  adultsLine,
  childcareTotalLine,
  countsLines,
  householdEntries,
  includesOthersLine,
  kidsLine,
  type CountsRow,
  type HeadCountTotals,
} from "@/shared/headCounts";
import { displayName, initials } from "@/shared/names";
import { NO_WAITING_LIST } from "@/shared/spots";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Text } from "@/ui/Text";

import { curly } from "./curly";
import { WaitingList } from "./WaitingList";

type Person = ReplySummary["goingNames"][number];

/**
 * The lists as they stand after the member's own reply: their row follows
 * `mine`, so it moves the moment they answer, without reading the event again.
 * On the waiting list they are in none of them.
 * No list holds a name while the event keeps who's coming from the member.
 */
export function comingLists(replies: ReplySummary, viewer: Viewer): Record<AttendeeListKey, Person[]> {
  if (replies.namesHidden) return { going: [], maybe: [], no: [], noReply: [] };
  const { host, mine } = replies;
  const read = [
    replies.household,
    replies.goingNames,
    replies.maybeNames ?? [],
    host?.noNames ?? [],
    host?.noReplyNames ?? [],
  ]
    .flat()
    .find((person) => person.id === viewer.userId);
  const self: Person = {
    id: viewer.userId,
    first_name: viewer.firstName,
    last_name: viewer.lastName,
    preferred_name: viewer.preferredName,
    suffix: viewer.suffix,
    avatar_url: viewer.avatarUrl ?? null,
    family_id: read?.family_id ?? null,
  };
  const placed = (people: Person[] | undefined, own: boolean) => [
    ...(people ?? []).filter((person) => person.id !== viewer.userId),
    ...(own ? [self] : []),
  ];
  // A host from outside the group is not one of the people a reply is awaited from.
  const awaited = !!host?.noReplyNames.some((person) => person.id === viewer.userId);
  return {
    going: placed(replies.goingNames, mine === "yes" && !replies.waitingIds?.includes(viewer.userId)),
    maybe: placed(replies.maybeNames, mine === "maybe"),
    no: placed(host?.noNames, !!host && mine === "no"),
    noReply: placed(host?.noReplyNames, awaited && mine === null),
  };
}

function PersonRow({ person, isMaybe = false }: { person: Person; isMaybe?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <AdaptiveRow style={styles.person}>
      <Avatar initials={initials(person)} size={40} photo={person.avatar_url} />
      <Text variant="body" style={styles.name}>
        {displayName(person)}
      </Text>
      {isMaybe ? (
        <Text variant="callout" color={colors.muted}>
          Maybe
        </Text>
      ) : null}
    </AdaptiveRow>
  );
}

/** What a household brings, on one line; empty when it brings nothing. */
const setLine = (counts: CountsRow | null, details: ReplySummary["details"]) =>
  counts
    ? [...countsLines(counts), ...othersChoiceLines(details?.asks.questions ?? [], details?.host?.others ?? [], counts)].join(" · ")
    : "";

/** One of the host's lists, sorted again since the member's own row comes last. */
function HostList({
  heading,
  count,
  people,
  byHousehold,
  sets,
  details,
}: {
  heading: string;
  count: number;
  people: Person[];
  byHousehold: boolean;
  /** What each household on this list brings, on one line under its people. */
  sets: CountsRow[];
  /** The event's questions, and what each household's others chose. */
  details: ReplySummary["details"];
}) {
  const colors = useColors();
  const styles = useStyles();
  const placed = people
    .map((person, index) => ({ ...person, id: person.id ?? `unread-${index}`, family_id: byHousehold ? (person.family_id ?? null) : null }))
    .sort(byLastName);
  return (
    <View style={styles.list} testID={`attendees-${heading}`}>
      <AdaptiveRow style={styles.listHead}>
        <Text variant="bodyStrong" accessibilityRole="header" style={styles.name}>
          {heading}
        </Text>
        <Text variant="callout" color={colors.muted}>
          {String(count)}
        </Text>
      </AdaptiveRow>
      {householdEntries(placed, sets).map(({ key, people: together, counts }) => {
        const line = setLine(counts, details);
        if (together.length === 1 && !line) return <PersonRow key={key} person={together[0]} />;
        return (
          <View key={key} style={styles.household} testID="household-entry">
            {together.map((person) => (
              <PersonRow key={person.id} person={person} />
            ))}
            {line ? (
              <Text variant="callout" color={colors.muted}>
                {line}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** The date's adults and kids for everyone; the childcare total is read only for a host. */
function HeadCount({ totals }: { totals: HeadCountTotals }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.headCount} testID="head-count">
      <Text variant="heading">Head count</Text>
      <Text variant="bodyStrong">{`${adultsLine(totals.adults)} · ${kidsLine(totals.kids)}`}</Text>
      {totals.others > 0 ? (
        <Text variant="callout" color={colors.muted}>
          {includesOthersLine(totals.others)}
        </Text>
      ) : null}
      {totals.childcare_kids ? <Text variant="callout">{childcareTotalLine(totals.childcare_kids)}</Text> : null}
    </View>
  );
}

/**
 * For a host, everyone by their answer. For anyone else, who answered Going, then who answered
 * Maybe, or only how many when the event keeps the names back; nothing when nobody has.
 * `action` is a host's button, above the lists.
 */
export function WhosComing({ replies, viewer, action }: { replies: ReplySummary; viewer: Viewer; action?: ReactNode }) {
  const colors = useColors();
  const styles = useStyles();
  const lists = comingLists(replies, viewer);
  const { host } = replies;
  const counts = { going: replies.going, maybe: replies.maybe, no: host?.no ?? 0, noReply: host?.noReply ?? 0 };
  const count = curly(countLine(counts));
  const waiting = replies.waiting ?? NO_WAITING_LIST;
  if (!action && !count && lists.going.length + lists.maybe.length + waiting.size === 0) return null;
  const totals = replies.headCounts?.totals;
  return (
    <View style={styles.stack} testID="whos-coming">
      <View style={styles.head}>
        <Text variant="heading">Who’s coming</Text>
        {count ? (
          <Text variant="callout" color={colors.muted}>
            {count}
          </Text>
        ) : null}
      </View>
      {action}
      {host ? (
        ATTENDEE_LISTS.filter(({ key }) => counts[key] > 0).map(({ key, heading, byHousehold }) => (
          <HostList
            key={key}
            heading={curly(heading)}
            count={counts[key]}
            people={lists[key]}
            byHousehold={byHousehold}
            sets={key === "going" ? (replies.headCounts?.sets ?? []).filter((set) => set.waiting_order == null) : []}
            details={replies.details}
          />
        ))
      ) : (
        <>
          {lists.going.map((person, index) => (
            <PersonRow key={person.id ?? index} person={person} />
          ))}
          {lists.maybe.map((person, index) => (
            <PersonRow key={person.id ?? index} person={person} isMaybe />
          ))}
        </>
      )}
      {waiting.size > 0 ? <WaitingList list={waiting} lineOf={(set) => (host ? setLine(set, replies.details) : "")} /> : null}
      {totals && totals.adults + totals.kids > 0 ? <HeadCount totals={totals} /> : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    stack: {
      gap: space.sm,
      paddingTop: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    head: { gap: 2 },
    list: { gap: space.sm, paddingTop: space.sm },
    listHead: { gap: space.sm, justifyContent: "space-between" },
    household: {
      gap: space.sm,
      padding: space.sm,
      borderRadius: radius.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    person: { gap: space.md },
    headCount: {
      gap: space.xs,
      paddingTop: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    name: adaptiveText,
  }),
);
