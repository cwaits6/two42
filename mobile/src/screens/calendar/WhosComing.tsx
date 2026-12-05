import { StyleSheet, View } from "react-native";

import type { ReplySummary, Viewer } from "@/data/types";
import { displayName, initials } from "@/shared/names";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Text } from "@/ui/Text";

type Person = ReplySummary["goingNames"][number];

/**
 * The lists as they stand after the member's own reply: their row follows
 * `mine`, so it moves the moment they answer, without reading the event again.
 */
export function comingLists(replies: ReplySummary, viewer: Viewer): { going: Person[]; maybe: Person[] } {
  const self: Person = {
    id: viewer.userId,
    first_name: viewer.firstName,
    last_name: viewer.lastName,
    preferred_name: viewer.preferredName,
    suffix: viewer.suffix,
    avatar_url: viewer.avatarUrl ?? null,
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

/** Who answered Going, then who answered Maybe; nothing when nobody has. */
export function WhosComing({ replies, viewer }: { replies: ReplySummary; viewer: Viewer }) {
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
      {going.map((person, index) => row(person, index, false))}
      {maybe.map((person, index) => row(person, index, true))}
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
  name: adaptiveText,
});
