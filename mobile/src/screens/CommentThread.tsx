import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Text } from "@/ui/Text";

/** One choice in a comment's `…` menu. */
export type CommentMenuItem = { label: string; run: () => void };

export type ThreadComment = {
  id: string;
  /** The writer as the viewer may see them. */
  writer: string;
  mine: boolean;
  /** When it was written, already worded for display. */
  time: string;
  body: string;
  /** Further badges after You, such as Private. */
  badges?: string[];
  /** The buttons under the comment; none when the viewer may do nothing to it. */
  actions?: ReactNode;
  /** Shown in place of the text while the viewer edits the comment. */
  editor?: ReactNode;
  /** The comment's `…` menu; no button when empty. */
  menu?: CommentMenuItem[];
};

/** The comments, oldest first, then whatever adds one. */
export function CommentThread({
  comments,
  testID,
  children,
}: {
  comments: ThreadComment[];
  /** On each comment, for the simulator flows. */
  testID: string;
  children?: ReactNode;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.thread}>
      {comments.length === 0 ? (
        <Text variant="callout" color={colors.muted}>
          No comments yet.
        </Text>
      ) : null}
      {comments.map((comment) => (
        <View key={comment.id} style={styles.comment} testID={testID}>
          <View style={styles.meta}>
            <Text variant="bodyStrong">{comment.writer}</Text>
            {comment.mine ? <Badge label="You" /> : null}
            {comment.badges?.map((label) => <Badge key={label} label={label} />)}
            <Text variant="caption" color={colors.muted}>
              {comment.time}
            </Text>
            {comment.menu?.length ? <CommentMenu items={comment.menu} testID={`${testID}-more`} /> : null}
          </View>
          {comment.editor ?? (
            <>
              <Text variant="body" selectable>
                {comment.body}
              </Text>
              {comment.actions}
            </>
          )}
        </View>
      ))}
      {children}
    </View>
  );
}

function CommentMenu({ items, testID }: { items: CommentMenuItem[]; testID: string }) {
  const colors = useColors();
  const styles = useStyles();
  const options = [...items.map((item) => item.label), "Cancel"];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="More actions"
      onPress={() =>
        showActionSheet({ options, cancelButtonIndex: options.length - 1 }, (index) => {
          items[index]?.run();
        })
      }
      style={({ pressed }) => [styles.more, pressed && styles.pressed]}
      testID={testID}
    >
      <Icon name="more" size={20} tintColor={colors.muted} />
    </Pressable>
  );
}

function Badge({ label }: { label: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.badge}>
      <Text variant="caption" color={colors.subtle}>
        {label}
      </Text>
    </View>
  );
}

/** The text box and its button. The draft stays when the post is refused, with the refusal under it. */
export function CommentForm({
  label = "Add a comment",
  submitLabel = "Post comment",
  initialBody = "",
  max,
  extras,
  onPost,
  onCancel,
  autoFocus,
  inputTestID,
  postTestID,
}: {
  label?: string;
  submitLabel?: string;
  /** The text to start from when editing. */
  initialBody?: string;
  max: number;
  /** Further choices under the text, told whether a post is under way. */
  extras?: (busy: boolean) => ReactNode;
  onPost: (body: string) => Promise<WriteResult>;
  /** Offers Cancel beside the button. */
  onCancel?: () => void;
  /** Opens the keyboard with the cursor after the text, for an edit. */
  autoFocus?: boolean;
  inputTestID?: string;
  postTestID?: string;
}) {
  const styles = useStyles();
  const [body, setBody] = useState(initialBody);
  const [busy, setBusy] = useState(false);
  // An object, so the same words twice in a row are read out twice.
  const [refusal, setRefusal] = useState<{ text: string } | null>(null);
  useReadOutOnAndroid(refusal?.text ?? null, refusal);

  async function post() {
    const text = body.trim();
    if (!text) {
      setRefusal({ text: "Write your comment first." });
      return;
    }
    setBusy(true);
    setRefusal(null);
    const result = await onPost(text);
    setBusy(false);
    if (!result.ok) {
      setRefusal({ text: result.message });
      return;
    }
    setBody("");
  }

  return (
    <View style={styles.form}>
      <Field
        label={label}
        testID={inputTestID}
        value={body}
        onChangeText={setBody}
        multiline
        autoFocus={autoFocus}
        // Counted in characters as a person sees them on the web; a UTF-16 maxLength never passes that limit.
        maxLength={max}
        editable={!busy}
        error={refusal?.text}
      />
      {extras?.(busy)}
      <Button label={submitLabel} busy={busy} onPress={post} testID={postTestID} />
      {onCancel ? <Button kind="plain" label="Cancel" disabled={busy} onPress={onCancel} /> : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    thread: { gap: space.md },
    comment: { gap: space.xs, padding: space.md, borderRadius: radius.md, backgroundColor: colors.paper },
    meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
    badge: {
      paddingHorizontal: space.sm,
      borderRadius: radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    form: { gap: space.sm, paddingTop: space.sm },
    more: { width: 48, height: 48, marginLeft: "auto", marginVertical: -space.sm, alignItems: "center", justifyContent: "center" },
    pressed: { opacity: 0.6 },
  }),
);
