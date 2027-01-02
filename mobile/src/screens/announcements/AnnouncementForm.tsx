import { Stack, useIsFocused, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, View, type ScrollViewInstance } from "react-native";

import type { ManagedAnnouncement } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { PUBLISH_CHOICES, announcementStatus, publishChoiceOf, publishFields, type PublishChoice, type PublishFields } from "@/shared/announcements";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import DatePicker from "@/ui/DatePicker";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Text } from "@/ui/Text";

import { announcementSession } from "./announcementSession";
import { successMessage, zoneName } from "./announcementContent";
import { documentContent, openDocument, sameDocument } from "./contentDocument";
import { ContentEditor, type ContentEditorHandle } from "./ContentEditor";

/** The web's button words, shortened to fit the header; the full words are read out. */
const ACTION: Record<PublishChoice, { short: string; full: string }> = {
  now: { short: "Publish", full: "Publish announcement" },
  schedule: { short: "Schedule", full: "Schedule announcement" },
  draft: { short: "Save draft", full: "Save draft" },
};

const CHOICES = [...PUBLISH_CHOICES];

type FieldErrors = { title?: string; scheduled_at?: string };

/** The next whole hour, the picker's starting point for a time not yet chosen. */
function nextHour(now: Date): Date {
  const next = new Date(now);
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  return next;
}

/** Add announcement, or Edit announcement when `announcement` is given: the web form's fields, rules and words. */
export function AnnouncementForm({ announcement }: { announcement?: ManagedAnnouncement }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const back = useBackWhileOpen();
  const focused = useIsFocused();
  const zone = viewer.timeZone;
  const initialChoice = announcement ? publishChoiceOf(announcement) : "now";

  const [title, setTitle] = useState(announcement?.title ?? "");
  const [opened] = useState(() => openDocument(announcement?.content));
  const editor = useRef<ContentEditorHandle>(null);
  const page = useRef<ScrollViewInstance>(null);
  const [choice, setChoice] = useState<PublishChoice>(initialChoice);
  const [scheduledAt, setScheduledAt] = useState(() =>
    initialChoice === "schedule" && announcement?.published_at ? new Date(announcement.published_at) : nextHour(new Date()),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<"save" | "delete" | null>(null);
  const busy = pending !== null;
  // The header button stays live for a tap that lands before it shows as disabled.
  const sending = useRef(false);
  // A write that landed while the form was out of sight closes it when the member comes back.
  const closeOnReturn = useRef<{ to?: Href } | null>(null);
  useEffect(() => {
    const pendingClose = closeOnReturn.current;
    if (focused && pendingClose && back(pendingClose.to)) closeOnReturn.current = null;
  }, [focused, back]);

  function close(to?: Href) {
    if (!back(to)) closeOnReturn.current = { to };
  }

  async function submit() {
    if (sending.current) return;
    const found: FieldErrors = {};
    if (!title.trim()) found.title = "Enter a title.";
    const now = new Date();
    // The picker already holds an instant; a wall-clock round trip would move one in a repeated hour.
    const fields: PublishFields =
      choice !== "schedule"
        ? publishFields(choice, "", zone, now, announcement ?? null)
        : scheduledAt > now
          ? { ok: true, is_published: true, published_at: scheduledAt.toISOString() }
          : { ok: false, error: "Enter a time that hasn't passed yet." };
    if (!fields.ok) found.scheduled_at = fields.error;
    setErrors(found);
    setFailure(null);
    const content = editor.current!.finish();
    if (!fields.ok || found.title || !content) return;

    const input = {
      title: title.trim(),
      is_published: fields.is_published,
      published_at: fields.published_at,
    };
    sending.current = true;
    setPending("save");
    const result = announcement
      ? await backend.saveAnnouncement(viewer, group.groupId, announcement.id, {
          ...input,
          // Left out when it didn't change, so what is stored stays exactly as it is.
          ...(sameDocument(opened, content) ? {} : { content: documentContent(content) }),
        })
      : await backend.addAnnouncement(viewer, group.groupId, { ...input, content: documentContent(content) });
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      setFailure(result.message);
      return;
    }
    // Busy stays set through the close: a second tap would add it again.
    announcementSession.wrote(group.groupId, { kind: "success", text: successMessage(choice, fields.published_at, zone) });
    // A published announcement's own page may be beneath the form; it can't show a draft or a scheduled one.
    const leavesPublished = announcement && announcementStatus(announcement) === "Published" && choice !== "now";
    close(leavesPublished ? (`/g/${group.groupId}/announcements` as Href) : undefined);
  }

  function confirmDelete() {
    if (!announcement || sending.current) return;
    Alert.alert(`Delete ${announcement.title}?`, "Members will no longer see it. This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void remove(announcement) },
    ]);
  }

  async function remove(target: ManagedAnnouncement) {
    if (sending.current) return;
    sending.current = true;
    setPending("delete");
    setFailure(null);
    const result = await backend.deleteAnnouncement(viewer, group.groupId, target.id);
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      setFailure(result.message);
      return;
    }
    announcementSession.wrote(group.groupId, { kind: "success", text: "Announcement deleted." });
    // Only a published announcement has a page of its own that may be beneath the form, and it is gone.
    close(announcementStatus(target) === "Published" ? (`/g/${group.groupId}/announcements` as Href) : undefined);
  }

  const action = ACTION[choice];
  return (
    <>
      {/* Closed mid-save, the save's own close would then dismiss the screen underneath. */}
      <Stack.Screen
        options={{ title: announcement ? "Edit announcement" : "Add announcement", gestureEnabled: !busy }}
      />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant="done"
          disabled={busy}
          accessibilityLabel={action.full}
          onPress={() => void submit()}
        >
          {action.short}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen scrollRef={page}>
        <Text variant="callout" color={colors.muted}>
          {`Posting to ${group.name}`}
        </Text>
        {pending === "save" ? (
          <View style={styles.pending} accessible accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>
            <ActivityIndicator color={colors.clayText} />
            <Text variant="callout" color={colors.muted}>
              Saving…
            </Text>
          </View>
        ) : null}
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="announcement-failure">
            {failure}
          </Text>
        ) : null}
        <Card style={styles.card}>
          <Field
            label="Title *"
            value={title}
            onChangeText={(value) => {
              setTitle(value);
              if (errors.title) setErrors((prev) => ({ ...prev, title: undefined }));
            }}
            error={errors.title}
            editable={!busy}
            autoFocus={!announcement}
            testID="announcement-title"
          />
          <ContentEditor ref={editor} page={page} initial={opened} editable={!busy} />
          <View style={styles.section}>
            <Text variant="label" color={colors.subtle}>
              When to publish
            </Text>
            <Segmented
              options={CHOICES}
              value={choice}
              disabled={busy}
              onChange={(next) => {
                setChoice(next);
                setErrors((prev) => ({ ...prev, scheduled_at: undefined }));
              }}
            />
            {choice === "schedule" ? (
              <View style={styles.section}>
                <Text variant="label" color={colors.subtle}>
                  Publish on *
                </Text>
                {/* The picker shows and sets the time in the church's zone, as the web's field does. */}
                <DatePicker
                  testID="announcement-publish-on"
                  accessibilityLabel="Publish on"
                  value={scheduledAt}
                  mode="datetime"
                  display="inline"
                  timeZoneName={zone}
                  disabled={busy}
                  onValueChange={(_event, date) => {
                    setScheduledAt(date);
                    if (errors.scheduled_at) setErrors((prev) => ({ ...prev, scheduled_at: undefined }));
                  }}
                />
                <Text variant="caption" color={colors.muted}>
                  {`Times are in ${zoneName(zone)}.`}
                </Text>
                {errors.scheduled_at ? (
                  <Text variant="caption" color={colors.danger} accessibilityRole="alert">
                    {errors.scheduled_at}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {choice === "draft" ? (
              <Text variant="caption" color={colors.muted}>
                Members won&apos;t see it until you publish it.
              </Text>
            ) : null}
          </View>
          <Text variant="caption" color={colors.muted}>
            * Required
          </Text>
        </Card>
        {announcement ? (
          <Button
            kind="danger"
            label="Delete announcement"
            busy={pending === "delete"}
            disabled={busy}
            onPress={confirmDelete}
            testID="announcement-delete"
          />
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.lg },
  section: { gap: space.sm },
  pending: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
