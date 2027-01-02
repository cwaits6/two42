import { randomUUID } from "expo-crypto";
import { useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import {
  NOBODY_TO_TELL,
  NOTE_LABEL,
  NOTE_TOO_LONG,
  noteTooLong,
  TELL_HELP_OFF,
  TELL_HELP_ON,
  TELL_LABEL,
  TELL_START,
  type Tell,
  type TellCheck,
  type TellChoice,
  type TellQuestion,
} from "@/shared/tell";
import { themedStyles } from "@/theme/themedStyles";
import { radius, READABLE_WIDTH, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { KeyboardSpace } from "@/ui/KeyboardSpace";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { curly } from "./curly";

/** The corner Material gives a bottom sheet. */
const MATERIAL_SHEET_RADIUS = 28;

/** How an action ended: a line that keeps the sheet open to try again, or what to do once it has closed. */
export type Ending = { failure: string } | { after: () => void };

/** One question about an event: whether to do it, and whether to tell people. */
export type TellStep = {
  title: string;
  text?: string;
  question: TellQuestion;
  /** Known before the sheet opened, so it isn't asked again. */
  check?: TellCheck;
  confirm: string;
  /** The confirm button while it runs. */
  running: string;
  destructive?: boolean;
  keep: string;
  /** A choice that leads to another question, which keeps the choice to tell and the note. */
  other?: { label: string; step: TellStep };
  /** `tell` is null when nobody is told. */
  run: (tell: Tell | null) => Promise<Ending>;
};

/** The choice to tell people, with a note; null `check` is still being read. */
function TellPeople({ check, choice, onChange, disabled }: { check: TellCheck | null; choice: TellChoice; onChange: (choice: TellChoice) => void; disabled: boolean }) {
  const styles = useStyles();
  if (check === "none") return null;
  if (check === "nobody") return <Text variant="body">{NOBODY_TO_TELL}</Text>;
  if (check === null) return <View accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }} style={styles.waiting} />;
  return (
    <View style={styles.choice}>
      <SwitchRow
        label={TELL_LABEL}
        detail={choice.isOn ? curly(TELL_HELP_ON) : TELL_HELP_OFF}
        value={choice.isOn}
        onChange={(isOn) => onChange({ ...choice, isOn })}
        disabled={disabled}
        testID="tell-switch"
      />
      {choice.isOn ? (
        <Field
          label={NOTE_LABEL}
          value={choice.note}
          onChangeText={(note) => onChange({ ...choice, note })}
          error={noteTooLong(choice) ? NOTE_TOO_LONG : null}
          editable={!disabled}
          multiline
          testID="tell-note"
        />
      ) : null}
    </View>
  );
}

/**
 * The sheet at the bottom of the window, above the keyboard. Android's is a Material bottom sheet: the app's
 * card color under large corners, which runs on behind the navigation bar its content stays clear of.
 */
function BottomSheet({ scroll, onClose, children }: { scroll: RefObject<ScrollViewInstance | null>; onClose: () => void; children: ReactNode }) {
  const styles = useStyles();
  const insets = useContext(SafeAreaInsetsContext);
  const backdrop = <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.backdrop} />;
  if (Platform.OS === "android") {
    return (
      <KeyboardSpace scroll={scroll}>
        {backdrop}
        <View style={styles.fill} pointerEvents="box-none">
          <View style={[styles.sheet, styles.material]} testID="tell-sheet">
            {children}
          </View>
        </View>
        {insets?.bottom ? <View style={[styles.underBar, { height: insets.bottom }]} /> : null}
      </KeyboardSpace>
    );
  }
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill}>
      {backdrop}
      <View style={styles.sheet} testID="tell-sheet">
        {children}
      </View>
    </KeyboardAvoidingView>
  );
}

function TellSheet({ viewer, first, open, onClose, onDismissed }: { viewer: Viewer; first: TellStep; open: boolean; onClose: (then?: () => void) => void; onDismissed: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const [step, setStep] = useState(first);
  const [choice, setChoice] = useState(TELL_START);
  const [read, setRead] = useState<{ step: TellStep; check: TellCheck } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // A failed try may have saved with the note it sent, and a second one with the same id can't change it.
  const [sent, setSent] = useState<TellStep | null>(null);
  const [running, setRunning] = useState(false);
  // One id for each question, so a second try after a lost answer tells nobody twice.
  const requestIds = useRef(new Map<TellStep, string>());
  const started = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  useReadOutOnAndroid(failure);

  useEffect(() => {
    if (step.check) return;
    let current = true;
    void backend.checkTell(viewer, step.question).then((check) => {
      if (current) setRead({ step, check });
    });
    return () => {
      current = false;
    };
  }, [viewer, step]);

  const check = step.check ?? (read?.step === step ? read.check : null);
  const tells = check === "ask" && choice.isOn;
  const close = () => {
    if (!running) onClose();
  };

  async function confirm() {
    if (started.current) return;
    started.current = true;
    const requestId = requestIds.current.get(step) ?? randomUUID();
    requestIds.current.set(step, requestId);
    setFailure(null);
    setRunning(true);
    const ending = await step.run(tells ? { note: choice.note.trim() || null, requestId } : null);
    started.current = false;
    setRunning(false);
    if (!("failure" in ending)) return onClose(ending.after);
    setFailure(ending.failure);
    if (tells) setSent(step);
  }

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={close} onDismiss={onDismissed} accessibilityViewIsModal>
      <BottomSheet scroll={scroll} onClose={close}>
        {/* At the largest text the note and the buttons are taller than the phone. */}
        <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text variant="heading">{step.title}</Text>
          {step.text ? <Text variant="body">{step.text}</Text> : null}
          <TellPeople check={check} choice={choice} onChange={setChoice} disabled={running || sent === step} />
          {failure ? (
            <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="tell-failure">
              {failure}
            </Text>
          ) : null}
          <Button
            label={running ? step.running : step.confirm}
            kind={step.destructive ? "danger" : "primary"}
            busy={running}
            disabled={check === null || (tells && noteTooLong(choice))}
            onPress={() => void confirm()}
            testID="tell-confirm"
          />
          {step.other ? (
            <Button
              kind="secondary"
              label={step.other.label}
              disabled={running}
              onPress={() => {
                setFailure(null);
                setStep(step.other!.step);
              }}
              testID="tell-other"
            />
          ) : null}
          <Button kind="plain" label={step.keep} disabled={running} onPress={close} testID="tell-keep" />
        </ScrollView>
      </BottomSheet>
    </Modal>
  );
}

/** Asks a host a question with the choice to tell people in it, which a system alert can't hold. Render `sheet` where it is asked. */
export function useTellSheet(viewer: Viewer) {
  const [asked, setAsked] = useState<{ step: TellStep; serial: number } | null>(null);
  const [open, setOpen] = useState(false);
  const next = useRef<(() => void) | undefined>(undefined);

  function settle() {
    const then = next.current;
    next.current = undefined;
    then?.();
  }

  return {
    ask(step: TellStep) {
      next.current = undefined;
      setAsked((last) => ({ step, serial: (last?.serial ?? 0) + 1 }));
      setOpen(true);
    },
    sheet: asked ? (
      <TellSheet
        key={asked.serial}
        viewer={viewer}
        first={asked.step}
        open={open}
        onClose={(then) => {
          next.current = then;
          setOpen(false);
          // iOS drops an alert shown, and a page left, while a modal is still closing; it waits for onDismiss.
          if (Platform.OS !== "ios") settle();
        }}
        onDismissed={settle}
      />
    ) : null,
  };
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    fill: { flex: 1, justifyContent: "flex-end" },
    backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
    sheet: {
      width: "100%",
      maxWidth: READABLE_WIDTH,
      maxHeight: "88%",
      alignSelf: "center",
      borderTopLeftRadius: radius.lg,
      borderTopRightRadius: radius.lg,
      overflow: "hidden",
      backgroundColor: colors.paper,
    },
    // Shrinks to the room the keyboard leaves, where the part of the window above is all it has.
    material: { flexShrink: 1, borderTopLeftRadius: MATERIAL_SHEET_RADIUS, borderTopRightRadius: MATERIAL_SHEET_RADIUS, backgroundColor: colors.card },
    underBar: { position: "absolute", bottom: 0, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center", backgroundColor: colors.card },
    content: { gap: space.lg, padding: space.xl, paddingBottom: space.xxl },
    choice: { gap: space.lg },
    waiting: { height: 96, borderRadius: radius.sm, backgroundColor: colors.sunken },
  }),
);
