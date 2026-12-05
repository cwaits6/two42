import { SymbolView } from "expo-symbols";
import { StyleSheet, View } from "react-native";

import type { ServingRosterMember } from "@/data/servingBackend";
import { colorOrDefault } from "@/shared/groups";
import { personInitials, personName } from "@/shared/servingDisplay";
import { colors, radius, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Card, PressableCard } from "@/ui/Card";
import { Text } from "@/ui/Text";

import type { ServingList, TeamCard } from "./servingList";

/** A team's color; the group's default when a team was saved without one. */
export function TeamDot({ color }: { color: string | null }) {
  return <View style={[styles.dot, { backgroundColor: colorOrDefault(color) }]} />;
}

function TeamLead() {
  return (
    <View style={styles.badge}>
      <Text variant="caption" color={colors.marigoldText}>
        Team lead
      </Text>
    </View>
  );
}

/** Who is on a team, shown to everyone who can open Serving. */
function Roster({ members }: { members: ServingRosterMember[] }) {
  if (members.length === 0) {
    return (
      <Text variant="callout" color={colors.muted}>
        No one is on this team yet.
      </Text>
    );
  }
  return (
    <View style={styles.roster}>
      {members.map((m) => (
        <View key={m.id} style={styles.chip}>
          <Avatar initials={personInitials(m)} size={28} photo={m.avatar_url} />
          <Text variant="callout" style={styles.chipName}>
            {personName(m)}
          </Text>
          {m.is_leader ? (
            <Text variant="caption" color={colors.marigoldText}>
              Team lead
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

/** The roster as the card's label reads it: a card that opens is one element, so its names are not reached one by one. */
function rosterLabel(card: TeamCard): string[] {
  if (card.members.length > 0) return card.members.map((m) => (m.is_leader ? `${personName(m)}, Team lead` : personName(m)));
  return card.showEmptyRoster ? ["No one is on this team yet."] : [];
}

function Team({ card, selected, onOpen }: { card: TeamCard; selected: boolean; onOpen: (teamId: string) => void }) {
  const body = (
    <>
      <AdaptiveRow style={styles.head}>
        <TeamDot color={card.color} />
        <View style={styles.text}>
          <View style={styles.title}>
            <Text variant="heading">{card.name}</Text>
            {card.lead ? <TeamLead /> : null}
          </View>
          {card.lines.map((line) => (
            <Text key={line} variant="callout" color={colors.muted}>
              {line}
            </Text>
          ))}
        </View>
        {card.opens ? <SymbolView name="chevron.right" size={14} tintColor={colors.muted} /> : null}
      </AdaptiveRow>
      {card.members.length > 0 || card.showEmptyRoster ? <Roster members={card.members} /> : null}
    </>
  );
  if (!card.opens) return <Card testID={`serving-team-${card.id}`}>{body}</Card>;
  return (
    <PressableCard
      testID={`serving-team-${card.id}`}
      selected={selected}
      accessibilityLabel={[card.name, card.lead ? "Team lead" : null, ...card.lines, ...rosterLabel(card)].filter(Boolean).join(", ")}
      onPress={() => onOpen(card.id)}
    >
      {body}
    </PressableCard>
  );
}

function Section({
  title,
  cards,
  selected,
  onOpen,
}: {
  title: string;
  cards: TeamCard[];
  selected: string | null;
  onOpen: (teamId: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text variant="eyebrow" color={colors.marigoldText} style={styles.sectionTitle}>
        {title.toUpperCase()}
      </Text>
      {cards.map((card) => (
        <Team key={card.id} card={card} selected={selected === card.id} onOpen={onOpen} />
      ))}
    </View>
  );
}

/** The teams people sign up for, then the teams that are a roster only. */
export function TeamList({
  list,
  selected,
  onOpen,
}: {
  list: ServingList;
  selected: string | null;
  onOpen: (teamId: string) => void;
}) {
  return (
    <>
      <Section title="Sign up to serve" cards={list.signUp} selected={selected} onOpen={onOpen} />
      <Section title="Teams" cards={list.roster} selected={selected} onOpen={onOpen} />
    </>
  );
}

const styles = StyleSheet.create({
  dot: { width: 16, height: 16, borderRadius: 8 },
  badge: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.marigold,
    borderRadius: radius.sm / 2,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  head: { gap: space.md },
  text: { ...adaptiveText, gap: 2 },
  title: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  roster: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.sm },
  chip: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairline,
    backgroundColor: colors.paper,
    paddingVertical: space.xs,
    paddingLeft: space.xs,
    paddingRight: space.md,
    maxWidth: "100%",
  },
  chipName: { flexShrink: 1 },
  section: { gap: space.md },
  sectionTitle: { paddingHorizontal: space.xs },
});
