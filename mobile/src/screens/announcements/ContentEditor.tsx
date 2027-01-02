import { useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from "react";
import { Platform, StyleSheet, TextInput, View, type ScrollViewInstance, type TextInputInstance, type ViewInstance } from "react-native";

import { blockText, isSafeLink, numberOf } from "@/shared/announcementFormat";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Text, TEXT_MAX_SCALE } from "@/ui/Text";

import {
  canCreateLink,
  canIndent,
  canOutdent,
  changeLeft,
  changeText,
  createLink,
  editLink,
  hasStyle,
  indent,
  joinAbove,
  linkAt,
  outdent,
  removeLink,
  setKind,
  splitBlock,
  toggleStyle,
  touchesLink,
  type Edit,
  type EditorBlock,
  type LeftBox,
  type NextStyle,
  type NextTyped,
  type Selection,
  type Style,
} from "./contentDocument";
import { FormatControls, kindName, LinkPanel } from "./FormatControls";
import { blockTextStyle, FormattedText, indentOf, markerOf } from "./FormattedText";
import { useKeyboardRoom } from "./keyboardRoom";

export const LINK_UNSAFE = "Enter a link that starts with http://, https://, mailto: or tel:.";

/**
 * A Backspace and a change this close together are one key. Android can report the
 * change first. An iPhone or iPad reports the key first, and calls a forward delete Backspace too.
 */
const SAME_KEY_MS = 40;
/**
 * Android reports a keyboard's own Enter key when it goes down and again when it comes up,
 * both to the same text box until the next has focus. Long enough for a slow phone; a
 * second press this soon is taken as the same one.
 */
const SAME_ENTER_MS = 250;
const now = () => Date.now();

type Panel = { editing: boolean; address: string; opened: string; error: string | null };

type State = {
  blocks: EditorBlock[];
  /** Kept while the text box has no focus, so a control acts on what was selected. */
  selection: Selection;
  /** `left` once the cursor was seen elsewhere. */
  next: (NextTyped & { left: boolean }) | null;
  panel: Panel | null;
};

export type ContentEditorHandle = {
  /** The content to save, with a link still being entered applied; null when that link's address is refused. */
  finish: () => EditorBlock[] | null;
};

const endOf = (block: EditorBlock): Selection => {
  const end = blockText(block).length;
  return { key: block.key, start: end, end };
};

const nextAt = ({ next, selection }: State): NextStyle | null =>
  next && selection.start === next.at && selection.end === next.at ? next.style : null;

/**
 * An announcement's content to write and format. Each block is a text box of its
 * own, with the controls under the one being edited.
 */
export function ContentEditor({
  initial,
  editable,
  page,
  ref,
}: {
  initial: EditorBlock[];
  editable: boolean;
  /** The page the editor scrolls in. */
  page?: RefObject<ScrollViewInstance | null>;
  ref?: Ref<ContentEditorHandle>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [state, setState] = useState<State>(() => ({
    blocks: initial,
    selection: endOf(initial[initial.length - 1]),
    next: null,
    panel: null,
  }));
  // Several of a text box's events can arrive before the next render, each after the one before.
  const latest = useRef(state);
  const inputs = useRef(new Map<string, TextInputInstance>());
  const cursors = useRef(new Map<string, Selection>());
  const focusOn = useRef<Selection | null>(null);
  const addressInput = useRef<TextInputInstance>(null);
  const changedAt = useRef(0);
  const enteredAt = useRef<{ key: string; at: number } | null>(null);
  // Until the next text box has focus, keys still go to the one before it.
  const left = useRef<LeftBox | null>(null);
  const backspace = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const controlsView = useRef<ViewInstance>(null);
  const keepControlsInView = useKeyboardRoom(page, () => {
    const { blocks, selection } = latest.current;
    const block = inputs.current.get(selection.key);
    const bar = controlsView.current;
    const end = endOf(blocks.find(({ key }) => key === selection.key)!).end;
    return block && bar ? { block, bar, atEnd: selection.end === end } : null;
  });

  function update(change: Partial<State>) {
    latest.current = { ...latest.current, ...change };
    setState(latest.current);
  }

  /** Shows an edit and puts the cursor where it left it. */
  function apply(edit: Edit | null, change: Partial<State> = {}) {
    focusOn.current = edit?.selection ?? latest.current.selection;
    update({ next: null, ...edit, ...change });
  }

  useEffect(() => {
    const to = focusOn.current;
    if (!to) return;
    focusOn.current = null;
    const input = inputs.current.get(to.key);
    input?.focus();
    input?.setSelection(to.start, to.end);
  });

  useEffect(() => () => clearTimeout(backspace.current?.timer), []);

  /** Shows an edit made in a text box, which may move the cursor to another. */
  function moveOn(edit: Edit | null) {
    if (!edit) return;
    const { blocks, selection } = latest.current;
    if (!left.current && edit.selection.key !== selection.key) {
      left.current = { ...selection, text: blockText(blocks.find(({ key }) => key === selection.key)!) };
    }
    apply(edit);
  }

  function onChangeText(key: string, text: string) {
    if (backspace.current) {
      const block = latest.current.blocks.find((b) => b.key === key);
      // Text went after the cursor, so the key was a forward delete.
      settleBackspace(!!block && text.length < blockText(block).length);
    }
    const { blocks, selection, next } = latest.current;
    if (left.current?.key === key) {
      const moved = changeLeft(blocks, left.current, text, selection, next);
      if (!moved) return;
      changedAt.current = now();
      left.current = moved.left;
      return apply(moved.edit);
    }
    left.current = null;
    const edit = changeText(blocks, key, text, selection, next);
    if (!edit) return;
    changedAt.current = now();
    if (edit.selection.key === key) update({ ...edit, next: null });
    else apply(edit);
  }

  function onSelect(key: string, { start, end }: { start: number; end: number }) {
    const selection = { key, start, end };
    cursors.current.set(key, selection);
    const { selection: was, next } = latest.current;
    if (was.key !== key || (was.start === start && was.end === end)) return;
    // Android can report where typing left the cursor before the typing itself, so one move alone keeps the style.
    update({ selection, next: next && !next.left ? { ...next, left: true } : null });
  }

  function onFocus(block: EditorBlock) {
    if (left.current?.key !== block.key) left.current = null;
    if (latest.current.selection.key === block.key) return;
    update({ selection: cursors.current.get(block.key) ?? endOf(block), next: null });
  }

  function onBackspace(key: string) {
    settleBackspace();
    if (!atStart(key)) return;
    if (Platform.OS !== "android") backspace.current = { key, timer: setTimeout(settleBackspace, SAME_KEY_MS) };
    else if (now() - changedAt.current >= SAME_KEY_MS) moveOn(joinAbove(latest.current.blocks, key));
  }

  const atStart = (key: string) => {
    const { selection } = latest.current;
    return selection.key === key && selection.start === 0 && selection.end === 0;
  };

  /** Acts on a Backspace still waiting to be told from a forward delete, or drops it. */
  function settleBackspace(drop = false) {
    const waiting = backspace.current;
    if (!waiting) return;
    clearTimeout(waiting.timer);
    backspace.current = null;
    if (!drop && atStart(waiting.key)) moveOn(joinAbove(latest.current.blocks, waiting.key));
  }

  /** `at` is when the phone saw the key, however late the event is handled. */
  function onEnter(key: string, at: number) {
    settleBackspace();
    if (Platform.OS === "android") {
      const last = enteredAt.current;
      const again = last?.key === key && at - last.at < SAME_ENTER_MS;
      enteredAt.current = again ? null : { key, at };
      if (again) return;
    }
    const { blocks, selection } = latest.current;
    if (selection.key === key || left.current?.key === key) moveOn(splitBlock(blocks, selection));
  }

  function onStyle(style: Style) {
    const { blocks, selection } = latest.current;
    if (selection.end > selection.start) return apply(toggleStyle(blocks, selection, style));
    const block = blocks.find(({ key }) => key === selection.key)!;
    const chosen = nextAt(latest.current);
    const on = !hasStyle(block, selection, style, chosen);
    apply(null, { next: { style: { ...chosen, [style]: on }, at: selection.start, left: false } });
  }

  function openPanel() {
    const { blocks, selection } = latest.current;
    const link = linkAt(blocks.find(({ key }) => key === selection.key)!, selection);
    const address = link?.href ?? "";
    update({ panel: { editing: !!link, address, opened: address, error: null }, next: null });
  }

  /** Applies the address entered; null, with the error shown, when it is refused. */
  function confirmLink(): Edit | null {
    const { blocks, selection, panel } = latest.current;
    if (!panel) return null;
    const address = panel.address.trim();
    if (!isSafeLink(address)) {
      update({ panel: { ...panel, error: LINK_UNSAFE } });
      return null;
    }
    return panel.editing ? editLink(blocks, selection, address) : createLink(blocks, selection, address);
  }

  useImperativeHandle(ref, () => ({
    finish() {
      settleBackspace();
      const { panel } = latest.current;
      if (panel && panel.address.trim() !== panel.opened.trim()) {
        const edit = confirmLink();
        if (!edit) {
          addressInput.current?.focus();
          return null;
        }
        update({ ...edit, panel: null });
      }
      return latest.current.blocks;
    },
  }));

  const { blocks, selection, panel } = state;
  const numbers = numberOf(blocks);
  const next = nextAt(state);
  const act = (edit: (blocks: readonly EditorBlock[], selection: Selection) => Edit | null) => () =>
    apply(edit(latest.current.blocks, latest.current.selection));

  function controlsFor(block: EditorBlock) {
    if (panel) {
      return (
        <LinkPanel
          inputRef={addressInput}
          action={panel.editing ? "Edit link" : "Create link"}
          address={panel.address}
          error={panel.error}
          disabled={!editable}
          onChange={(address) => update({ panel: { ...latest.current.panel!, address, error: null } })}
          onConfirm={() => {
            const edit = confirmLink();
            if (edit) apply(edit, { panel: null });
          }}
          onCancel={() => apply(null, { panel: null })}
        />
      );
    }
    const inLink = linkAt(block, selection) !== null;
    return (
      <FormatControls
        block={block}
        disabled={!editable}
        onKind={(kind) => apply(setKind(latest.current.blocks, latest.current.selection, kind))}
        onKindClosed={() => apply(null)}
        controls={[
          { name: "Bold", icon: "bold", selected: hasStyle(block, selection, "bold", next), onPress: () => onStyle("bold") },
          { name: "Italic", icon: "italic", selected: hasStyle(block, selection, "italic", next), onPress: () => onStyle("italic") },
          { name: inLink ? "Edit link" : "Create link", icon: "link", disabled: !inLink && !canCreateLink(block, selection), onPress: openPanel },
          { name: "Remove link", icon: "removeLink", disabled: !touchesLink(block, selection), onPress: act(removeLink) },
          { name: "Outdent", icon: "outdent", disabled: !canOutdent(blocks, block.key), onPress: act(outdent) },
          { name: "Indent", icon: "indent", disabled: !canIndent(blocks, block.key), onPress: act(indent) },
        ]}
      />
    );
  }

  return (
    <View style={styles.section}>
      <Text variant="label" color={colors.subtle}>
        Content
      </Text>
      <View style={styles.box}>
        {blocks.map((block, i) => {
          const look = blockTextStyle(block, colors);
          const marker = markerOf(block, numbers[i]);
          const kind = kindName(block);
          return (
            <View key={block.key}>
              <View
                style={[styles.block, { marginLeft: indentOf(block) }, block.type === "quote" && styles.quote]}
              >
                {marker ? (
                  <Text color={look.color} style={styles.marker}>
                    {marker}
                  </Text>
                ) : null}
                <TextInput
                  ref={(input) => {
                    if (input) inputs.current.set(block.key, input);
                    else inputs.current.delete(block.key);
                  }}
                  accessibilityLabel={block.type === "paragraph" ? "Content" : `Content, ${kind}`}
                  multiline
                  scrollEnabled={false}
                  // Enter is reported without a new line in the text, which starts the next block instead.
                  submitBehavior="submit"
                  returnKeyType={Platform.OS === "android" ? "next" : undefined}
                  editable={editable && !panel}
                  maxFontSizeMultiplier={TEXT_MAX_SCALE}
                  onChangeText={(text) => onChangeText(block.key, text)}
                  onSelectionChange={({ nativeEvent }) => onSelect(block.key, nativeEvent.selection)}
                  onFocus={() => onFocus(block)}
                  onSubmitEditing={({ timeStamp }) => onEnter(block.key, timeStamp)}
                  onKeyPress={({ nativeEvent }) => {
                    if (nativeEvent.key === "Backspace") onBackspace(block.key);
                  }}
                  {...(Platform.OS === "android" && {
                    // Android's own cursor and selection are teal.
                    cursorColor: colors.clayText,
                    selectionHandleColor: colors.clayText,
                    selectionColor: colors.clayTint,
                  })}
                  style={[look, styles.input]}
                  testID={i === 0 ? "announcement-content" : `announcement-content-${i + 1}`}
                >
                  <FormattedText block={block} />
                </TextInput>
              </View>
              {block.key === selection.key ? (
                <View ref={controlsView} onLayout={keepControlsInView} collapsable={false}>
                  {controlsFor(block)}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const PAD = space.sm;

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    section: { gap: space.xs },
    box: {
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.field,
      paddingHorizontal: space.md,
      paddingVertical: space.xs,
    },
    block: { flexDirection: "row", gap: space.sm },
    quote: { borderLeftWidth: 3, borderLeftColor: colors.clay, paddingLeft: space.md },
    marker: { minWidth: 16, flexShrink: 0, paddingTop: PAD },
    input: { flex: 1, minHeight: MIN_TARGET, paddingHorizontal: 0, paddingTop: PAD, paddingBottom: PAD, textAlignVertical: "top" },
  }),
);
