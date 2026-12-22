import { StyleSheet, View } from "react-native";

import type { ReplySummary, Viewer } from "@/data/types";
import {
  adultsLine,
  childcareTotalLine,
  countsLines,
  householdEntries,
  includesOthersLine,
  kidsLine,
  shownCounts,
  type HeadCountSettings,
  type HeadCountTotals,
} from "@/shared/headCounts";
import { displayName, initials } from "@/shared/names";
import { colors, radius, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Text } from "@/ui/Text";

type Person = ReplySummary["goingNames"][number];

/**
 * The lists as they stand after the member's own reply: their row follows
 * `mine`, so it moves the moment they answer, without reading the event again.
 */
export function comingLists(replies: ReplySummary, viewer: Viewer): { going: Person[]; maybe: Person[] } {
  const read = [...replies.household, ...replies.goingNames, ...(replies.maybeNames ?? [])].find((p) => p.id === viewer.userId);
  const self: Person = {
    id: viewer.userId,
    first_name: viewer.firstName,
    last_name: viewer.lastName,
    preferred_name: viewer.preferredName,
    suffix: viewer.suffix,
    avatar_url: viewer.avatarUrl ?? null,
    family_id: read?.family_id ?? null,
    relationship: read?.relationship,
  };
  const others = (people: Person[] | undefined) => (people ?? []).filter((person) => person.id !== viewer.userId);
  return {
    going: [...others(replies.goingNames), ...(replies.mine === "yes" ? [self] : [])],
    maybe: [...others(replies.maybeNames), ...(replies.mine === "maybe" ? [self] : [])],
  };
}

/** "3 going · 2 maybe", a part left out when it is none. */
export function comingCount(going: number, maybe: number): string {
  return [going > 0 ? `${going} going` : null, maybe > 0 ? `${maybe} maybe` : null].filter(Boolean).join(" · ");
}

/** The date's adults and kids for everyone; the childcare total is read only for a host. */
function HeadCount({ totals }: { totals: HeadCountTotals }) {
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
 * Who answered Going, then who answered Maybe; nothing when nobody has. For a host, a household's
 * Going people sit together with its counts on one line under them.
 */
export function WhosComing({
  replies,
  viewer,
  settings,
  host = false,
}: {
  replies: ReplySummary;
  viewer: Viewer;
  settings: HeadCountSettings;
  host?: boolean;
}) {
  const { going, maybe } = comingLists(replies, viewer);
  const count = comingCount(replies.going, replies.maybe);
  if (!count && going.length + maybe.length === 0) return null;
  const row = (person: Person, index: number, isMaybe: boolean) => (
    <AdaptiveRow key={`${isMaybe ? "maybe" : "going"}-${person.id ?? index}`} style={styles.person}>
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
  // Someone whose id wasn't read stands alone, under a key no household has.
  const placed = going.map((person, index) => ({ ...person, id: person.id ?? `unread-${index}`, family_id: person.family_id ?? null }));
  const households = () =>
    householdEntries(placed, replies.headCounts?.sets ?? []).map(({ key, people, counts }) => {
      const kids = people.filter((p) => p.relationship === "child").length;
      const line = counts ? countsLines(shownCounts(counts, settings, kids)).join(" · ") : "";
      if (people.length === 1 && !line) return row(people[0], 0, false);
      return (
        <View key={key} style={styles.household} testID="household-entry">
          {people.map((person) => row(person, 0, false))}
          {line ? (
            <Text variant="callout" color={colors.muted}>
              {line}
            </Text>
          ) : null}
        </View>
      );
    });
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
      {host ? households() : going.map((person, index) => row(person, index, false))}
      {maybe.map((person, index) => row(person, index, true))}
      {totals && totals.adults + totals.kids > 0 ? <HeadCount totals={totals} /> : null}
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
  person: { gap: space.md },
  household: { gap: space.sm, padding: space.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.hairline },
  headCount: {
    gap: space.xs,
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  name: adaptiveText,
});
