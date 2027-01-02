import { useEffect, useEffectEvent } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { ReplySummary, RsvpStatus } from "@/data/types";
import { NO_ASKS } from "@/shared/answerDetails";
import { EVERY_DATE_HELP, SAVE_EVERY_DATE, type EveryDateStatus } from "@/shared/everyDate";
import { countsLines, type HeadCountSettings } from "@/shared/headCounts";
import { householdSummary } from "@/shared/householdReply";
import { goingOpensForm } from "@/shared/questions";
import { HOST_ONLY_LINE, placeLines, replyRules, type DateSpots } from "@/shared/spots";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Icon } from "@/ui/Icon";
import { Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AnswerFields } from "./AnswerFields";
import { AnswerPlace, SpotFacts } from "./AnswerStatus";
import { AnswerUnread } from "./AnswerUnread";
import { curly } from "./curly";
import { EveryDateChoice } from "./EveryDateChoice";
import { CHOOSE_WHO, HouseholdChooser } from "./HouseholdChooser";
import { heldStatuses } from "./householdReplies";
import { useAnswerDraft, type SaveAnswer } from "./useAnswerDraft";
import { NO_EVENT_LINK, type EventLink } from "./useEventLink";
import { useFreshOpening } from "./useFreshOpening";
import { useEveryDate, type SaveEveryDate } from "./useEveryDate";

const alreadyRead = () => Promise.resolve(true);

const CHOICES: { status: RsvpStatus; label: string }[] = [
  { status: "yes", label: "Going" },
  { status: "maybe", label: "Maybe" },
  { status: "no", label: "Can’t go" },
];

/**
 * The answer on an event's page: who the reply is for, when there is anyone
 * else to choose, the reply itself, and what the household has answered. The
 * chosen answer carries a check mark, never color alone. When the event asks
 * for anything, or once the block is opened again, an answer waits for Save.
 * The block folds once the member has answered. A repeating event adds a choice
 * for every date under it, for the same chosen people; only one of the two has
 * its fields open.
 */
export function EventAnswer({
  replies,
  viewerId,
  chosenIds,
  saving,
  savingEvery = null,
  settings,
  spots,
  goingPicked = false,
  everyDatePicked = false,
  link = NO_EVENT_LINK,
  linkOverSave = false,
  onToggle,
  onChooseOnlySelf,
  onSave,
  onSaveEvery,
  reads,
}: {
  replies: ReplySummary;
  viewerId: string;
  chosenIds: string[];
  /** The answer being saved, or none. */
  saving: RsvpStatus | null;
  /** The same for every date. */
  savingEvery?: EveryDateStatus | null;
  settings: HeadCountSettings;
  spots: DateSpots;
  /** Opened by a quick Going: it is picked and its fields are open, and nothing is saved. */
  goingPicked?: boolean;
  /** The same for Going to every date. */
  everyDatePicked?: boolean;
  /** The emailed link that opened the page, until it has been acted on. */
  link?: EventLink;
  /** A save was under way when the link opened, so its answer is saved even if it looks like theirs already. */
  linkOverSave?: boolean;
  onToggle: (id: string) => void;
  onChooseOnlySelf: () => void;
  onSave: SaveAnswer;
  onSaveEvery: SaveEveryDate;
  /** The page's own read, which the fields wait for each time they open; without it they open at once. */
  reads?: { readNow: () => Promise<boolean>; stale: string | null; partFailed: boolean };
}) {
  const statuses = heldStatuses(replies, viewerId);
  // The two write the same dates.
  const busy = !!saving || !!savingEvery;
  const linkOpensForm =
    link.reply === "yes" &&
    goingOpensForm(replies.details?.asks ?? NO_ASKS) &&
    !replyRules(spots, viewerId, [viewerId], replies.mine).off.includes("yes");
  const draft = useAnswerDraft({
    settings,
    replies,
    viewerId,
    chosenIds,
    saving: busy,
    goingPicked: goingPicked || linkOpensForm,
    startUnfolded: link.people.some((id) => replies.household.some((p) => p.id === id)),
    spots,
    onSave,
    onChooseOnlySelf,
  });
  // Out of the address before the save, and once: the page can be loaded again while it is open.
  const followLink = useEffectEvent(() => {
    if (link.take() && link.reply && !linkOpensForm) void draft.answerFromLink(link.reply, linkOverSave);
  });
  useEffect(() => {
    if (link.opened > 0) followLink();
  }, [link.opened]);
  const every = useEveryDate({ settings, replies, viewerId, chosenIds, saving: busy, startPicked: everyDatePicked, onSave: onSaveEvery });
  const wanted = every.fieldsOpen ? "every" : draft.fieldsOpen ? "date" : null;
  // A save shows the block unfolded while it runs, and choosing nobody hides the fields: neither is an opening.
  const fields = useFreshOpening(wanted, {
    readNow: reads?.readNow ?? alreadyRead,
    // What shows from the start was read for it by the page.
    confirmed: true,
    stale: null,
    partFailed: !!reads?.partFailed,
    hold: busy || chosenIds.length === 0,
  });
  const fieldsWait =
    fields.status === "reading" ? (
      <Loading rows={1} label="Loading your answer" />
    ) : fields.status === "failed" ? (
      <AnswerUnread reference={reads?.stale ?? null} onRetry={fields.retry} />
    ) : null;
  const { rules } = draft;
  const shown = draft.status;
  const nobody = chosenIds.length === 0;
  const off = busy || nobody;
  const waitingIds = replies.waitingIds ?? [];
  const isWaiting = waitingIds.includes(viewerId);
  const fromSeries = !!replies.fromSeriesIds?.includes(viewerId);
  const summary = householdSummary(
    { ...statuses, ...Object.fromEntries(waitingIds.map((id) => [id, null])) },
    viewerId,
    replies.household,
  );
  const place = placeLines(spots, { status: replies.mine, isWaiting, fromSeries }, viewerId);
  const label = (status: RsvpStatus) => CHOICES.find((c) => c.status === status)!.label;
  // An answer given for every date is named by its choice, and where it came from shows under it.
  const placeLabel = fromSeries && !isWaiting ? null : place.own;
  const foldedLabel = placeLabel ? curly(placeLabel) : replies.mine && !isWaiting ? label(replies.mine) : null;
  const chooser =
    replies.household.length > 1 ? (
      <HouseholdChooser people={replies.household} viewerId={viewerId} chosenIds={chosenIds} onToggle={onToggle} disabled={busy} />
    ) : null;
  const summaryLines = [
    ...summary.map(({ status, names }) => `${label(status)}: ${names}`),
    ...(draft.folded ? countsLines(draft.saved) : []),
  ];
  const summaryBlock =
    draft.folded || summaryLines.length > 0 ? (
      <View style={styles.summary} testID="household-summary" accessibilityLiveRegion="polite">
        {summaryLines.map((line) => (
          <Text key={line} variant="callout">
            {line}
          </Text>
        ))}
      </View>
    ) : null;
  return (
    <View style={styles.stack}>
      {draft.folded ? (
        <View style={styles.stack} testID="answer-folded">
          <SpotFacts spots={spots} />
          {foldedLabel ? (
            <View style={styles.foldedAnswer} testID="folded-answer">
              {isWaiting ? null : <Icon name="check" size={18} tintColor={colors.clayText} />}
              <Text variant="bodyStrong" style={styles.name}>
                {foldedLabel}
              </Text>
            </View>
          ) : null}
          <AnswerPlace lines={placeLabel ? { ...place, own: null } : place} />
          {summaryBlock}
          <Button
            kind="secondary"
            label="Change answer"
            disabled={busy}
            onPress={() => {
              every.close();
              draft.reopen();
            }}
            testID="event-change-answer"
          />
        </View>
      ) : (
        <>
          <SpotFacts spots={spots} />
          {chooser}
          <View style={styles.choices}>
            {CHOICES.map((choice) => {
              const chosen = shown === choice.status;
              const disabled = off || rules.off.includes(choice.status);
              return (
                <Pressable
                  key={choice.status}
                  testID={`event-reply-${choice.status}`}
                  accessibilityRole="button"
                  accessibilityLabel={choice.label}
                  accessibilityHint={nobody ? CHOOSE_WHO : undefined}
                  accessibilityState={{ selected: chosen, disabled, busy: saving === choice.status }}
                  disabled={disabled}
                  onPress={() => {
                    every.close();
                    void draft.choose(choice.status);
                  }}
                  style={({ pressed }) => [styles.choice, chosen && styles.chosen, (pressed || disabled) && styles.dim]}
                >
                  {chosen ? <Icon name="check" size={16} tintColor={colors.white} /> : null}
                  <Text variant="bodyStrong" color={chosen ? colors.white : colors.clayText}>
                    {choice.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {nobody ? <Text variant="callout">{CHOOSE_WHO}</Text> : null}
          {rules.hostOnly ? <Text variant="callout">{HOST_ONLY_LINE}</Text> : null}
          <AnswerPlace lines={place} />
          {wanted === "date" ? fieldsWait : null}
          {wanted === "date" && fields.status === "open" ? (
            <AnswerFields
              form={draft}
              people={replies.household}
              viewerId={viewerId}
              going={shown === "yes"}
              ceiling={rules.lowerOnly ? draft.saved : null}
              saving={busy}
              canSave={!!shown}
              saveLabel="Save"
              onSave={draft.save}
              testID="event-save-answer"
            />
          ) : null}
          {summaryBlock}
        </>
      )}
      {replies.everyDate ? (
        <View style={styles.every}>
          {draft.folded ? chooser : null}
          <EveryDateChoice
            shown={every.shown}
            busy={savingEvery}
            disabled={busy}
            nobody={nobody}
            onChoose={(tapped) => {
              draft.drop();
              void every.choose(tapped);
            }}
            statuses={every.statuses}
            people={replies.household}
            viewerId={viewerId}
            refusedLines={every.refusedLines}
          >
            {wanted === "every" ? fieldsWait : null}
            {wanted === "every" && fields.status === "open" ? (
              <AnswerFields
                form={every.form}
                people={replies.household}
                viewerId={viewerId}
                going
                saving={busy}
                canSave
                saveLabel={SAVE_EVERY_DATE}
                help={EVERY_DATE_HELP}
                onSave={every.save}
                testID="event-save-every-date"
              />
            ) : null}
          </EveryDateChoice>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  every: { gap: space.md, paddingTop: space.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  // Wraps inside the row, so a long name grows the row instead of leaving it.
  name: { flexShrink: 1 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: {
    minHeight: 48,
    flexDirection: "row",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.field,
    justifyContent: "center",
    flexGrow: 1,
    alignItems: "center",
    gap: space.xs,
  },
  chosen: { backgroundColor: colors.clay, borderColor: colors.clay },
  dim: { opacity: 0.7 },
  summary: { gap: space.xs },
  foldedAnswer: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
