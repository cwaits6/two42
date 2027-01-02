import { StyleSheet, View } from "react-native";

import type { ReplySummary, Viewer } from "@/data/types";
import {
  choiceTotalsLine,
  FOOD_TITLE,
  foodNeedsLines,
  NO_FOOD_NEEDS,
  NOTES_TITLE,
  saidEntries,
} from "@/shared/answerDetails";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Text } from "@/ui/Text";

import { comingLists } from "./WhosComing";

type Person = ReplySummary["goingNames"][number];

const placed = (people: Person[]) =>
  people.flatMap((person) => (person.id ? [{ ...person, id: person.id, family_id: person.family_id ?? null }] : []));

/** What people told the hosts for one date; nothing for anyone who isn't one. */
export function NotesAndAnswers({ replies, viewer }: { replies: ReplySummary; viewer: Viewer }) {
  const colors = useColors();
  const styles = useStyles();
  const { details } = replies;
  if (!details?.host) return null;
  const { asks, host, writers } = details;
  const lists = comingLists(replies, viewer);
  const going = placed(lists.going);
  const waiting = replies.waiting?.entries.flatMap((entry) => entry.people) ?? [];
  const entries = saidEntries(asks.questions, host, going, placed([...waiting, ...lists.maybe, ...lists.no]), placed(writers));
  const totals = asks.questions.flatMap((q) => {
    const line = choiceTotalsLine(q, host.totals);
    return line ? [{ id: q.id, prompt: q.prompt, line }] : [];
  });
  const foodNeeds = foodNeedsLines(going, host);
  return (
    <>
      {entries.length + totals.length > 0 ? (
        <View style={styles.section} testID="notes-and-answers">
          <Text variant="heading">{NOTES_TITLE}</Text>
          {totals.map(({ id, prompt, line }) => (
            <View key={id} testID="choice-totals">
              <Text variant="callout" color={colors.muted}>
                {prompt}
              </Text>
              <Text variant="bodyStrong">{line}</Text>
            </View>
          ))}
          {entries.map(({ key, notes, answers }) => (
            <View key={key} style={styles.entry} testID="said-entry">
              {notes.map((note, i) => (
                <Text key={`${i}-${note}`} variant="body" selectable>
                  {note}
                </Text>
              ))}
              {answers.map(({ questionId, prompt, lines }) => (
                <View key={questionId}>
                  <Text variant="callout" color={colors.muted}>
                    {prompt}
                  </Text>
                  {lines.map((line, i) => (
                    <Text key={`${i}-${line}`} variant="body">
                      {line}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          ))}
        </View>
      ) : null}
      {asks.foodNeeds ? (
        <View style={styles.section} testID="food-needs">
          <Text variant="heading">{FOOD_TITLE}</Text>
          {foodNeeds.length === 0 ? (
            <Text variant="callout" color={colors.muted}>
              {NO_FOOD_NEEDS}
            </Text>
          ) : (
            foodNeeds.map((line, i) => (
              <Text key={`${i}-${line}`} variant="body" selectable>
                {line}
              </Text>
            ))
          )}
        </View>
      ) : null}
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    section: {
      gap: space.sm,
      paddingTop: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    entry: {
      gap: space.sm,
      paddingTop: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
  }),
);
