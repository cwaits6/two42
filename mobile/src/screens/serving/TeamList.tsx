import { Icon } from "@/ui/Icon";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { colorOrDefault } from "@/shared/groups";
import { personInitials } from "@/shared/servingDisplay";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card, PressableCard } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { CARD_AVATARS, EMPTY_ROSTER, leadLine, peopleCount, rosterSummary, type ServingList, type TeamCard } from "./servingList";
import { TeamPeople } from "./TeamPeople";

/** A team's color; the group's default when a team was saved without one. */
export function TeamDot({ color }: { color: string | null }) {
  const styles = useStyles();
  return <View style={[styles.dot, { backgroundColor: colorOrDefault(color) }]} />;
}

function TeamLead() {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.badge}>
      <Text variant="caption" color={colors.marigoldText}>
        Team lead
      </Text>
    </View>
  );
}

/** Who is on a team, at one height however many people it has. */
function RosterSummary({ card }: { card: TeamCard }) {
  const stacked = useStacked();
  const colors = useColors();
  const styles = useStyles();
  const { members } = card;
  if (members.length === 0) {
    return (
      <Text variant="callout" color={colors.muted}>
        {EMPTY_ROSTER}
      </Text>
    );
  }
  const lead = leadLine(members);
  return (
    <View style={styles.summary}>
      <View style={styles.count}>
        <View style={styles.avatars} testID={`serving-team-avatars-${card.id}`}>
          {members.slice(0, CARD_AVATARS).map((m, i) => (
            <View key={m.id} style={[styles.avatar, i > 0 && styles.overlap]}>
              <Avatar initials={personInitials(m)} size={28} photo={m.avatar_url} />
            </View>
          ))}
        </View>
        <Text variant="callout" color={colors.muted}>
          {peopleCount(members.length)}
        </Text>
      </View>
      {lead ? (
        <Text variant="callout" color={colors.muted} numberOfLines={stacked && Platform.OS === "android" ? undefined : 1}>
          {lead}
        </Text>
      ) : null}
    </View>
  );
}

/** Every name, for a card that opens nothing: there is no team page to find them on. */
function ShowAll({ card }: { card: TeamCard }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const label = open ? "Show less" : "Show all";
  return (
    <>
      <Button
        kind="plain"
        label={label}
        accessibilityLabel={`${label}, ${card.name}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.showAll}
        testID={`serving-team-show-all-${card.id}`}
      />
      {open ? <TeamPeople members={card.members} /> : null}
    </>
  );
}

function Team({ card, selected, onOpen }: { card: TeamCard; selected: boolean; onOpen: (teamId: string) => void }) {
  const colors = useColors();
  const styles = useStyles();
  const words = (
    <>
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
    </>
  );
  const chevron = card.opens ? <Icon name="chevronRight" size={14} tintColor={colors.muted} /> : null;
  const body = (
    <>
      {Platform.OS === "android" ? (
        // The chevron stays beside the words at large text, as on every other row that opens a page.
        <View style={styles.beside}>
          <AdaptiveRow style={[styles.head, adaptiveText]}>{words}</AdaptiveRow>
          {chevron}
        </View>
      ) : (
        <AdaptiveRow style={styles.head}>
          {words}
          {chevron}
        </AdaptiveRow>
      )}
      {card.members.length > 0 || card.showEmptyRoster ? <RosterSummary card={card} /> : null}
      {!card.opens && card.members.length > 0 ? <ShowAll card={card} /> : null}
    </>
  );
  if (!card.opens) return <Card testID={`serving-team-${card.id}`}>{body}</Card>;
  return (
    <PressableCard
      testID={`serving-team-${card.id}`}
      selected={selected}
      accessibilityLabel={[card.name, card.lead ? "Team lead" : null, ...card.lines, ...rosterSummary(card)].filter(Boolean).join(", ")}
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
  const colors = useColors();
  const styles = useStyles();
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

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    dot: { width: 16, height: 16, borderRadius: 8 },
    badge: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.marigold,
      borderRadius: radius.sm / 2,
      paddingHorizontal: space.sm,
      paddingVertical: 2,
    },
    head: { gap: space.md },
    beside: { flexDirection: "row", alignItems: "center", gap: space.md },
    text: { ...adaptiveText, gap: 2 },
    title: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
    summary: { gap: 2, marginTop: space.sm },
    count: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
    avatars: { flexDirection: "row" },
    avatar: { borderRadius: 16, borderWidth: 2, borderColor: colors.card },
    overlap: { marginLeft: -10 },
    showAll: { alignSelf: "flex-start", marginLeft: -space.sm },
    section: { gap: space.md },
    sectionTitle: { paddingHorizontal: space.xs },
  }),
);
