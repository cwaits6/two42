import { StyleSheet, View } from "react-native";

import type { ReplySummary, Viewer } from "@/data/types";
import { ATTENDEE_LISTS, countLine, householdEntries, type AttendeeListKey } from "@/shared/attendees";
import { byLastName } from "@/shared/coHosts";
import { displayName, initials } from "@/shared/names";
import { colors, radius, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Text } from "@/ui/Text";

import { curly } from "./curly";

type Person = ReplySummary["goingNames"][number];

/**
 * The lists as they stand after the member's own reply: their row follows
 * `mine`, so it moves the moment they answer, without reading the event again.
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
  return {
    going: placed(replies.goingNames, mine === "yes"),
    maybe: placed(replies.maybeNames, mine === "maybe"),
    no: placed(host?.noNames, !!host && mine === "no"),
    noReply: placed(host?.noReplyNames, !!host && mine === null),
  };
}

function PersonRow({ person, isMaybe = false }: { person: Person; isMaybe?: boolean }) {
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

/** One of the host's lists, sorted again since the member's own row comes last. */
function HostList({ heading, count, people, byHousehold }: { heading: string; count: number; people: Person[]; byHousehold: boolean }) {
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
      {householdEntries(placed).map(({ key, people: together }) =>
        together.length === 1 ? (
          <PersonRow key={key} person={together[0]} />
        ) : (
          <View key={key} style={styles.household} testID="household-entry">
            {together.map((person) => (
              <PersonRow key={person.id} person={person} />
            ))}
          </View>
        ),
      )}
    </View>
  );
}

/**
 * For a host, everyone by their answer. For anyone else, who answered Going, then who answered
 * Maybe, or only how many when the event keeps the names back; nothing when nobody has.
 */
export function WhosComing({ replies, viewer }: { replies: ReplySummary; viewer: Viewer }) {
  const lists = comingLists(replies, viewer);
  const { host } = replies;
  const counts = { going: replies.going, maybe: replies.maybe, no: host?.no ?? 0, noReply: host?.noReply ?? 0 };
  const count = curly(countLine(counts));
  if (!count && lists.going.length + lists.maybe.length === 0) return null;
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
      {host ? (
        ATTENDEE_LISTS.filter(({ key }) => counts[key] > 0).map(({ key, heading, byHousehold }) => (
          <HostList key={key} heading={curly(heading)} count={counts[key]} people={lists[key]} byHousehold={byHousehold} />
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
    </View>
  );
}

const styles = StyleSheet.create({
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
  name: adaptiveText,
});
