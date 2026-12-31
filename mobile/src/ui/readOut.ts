import { useEffect } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/** Lets a closing sheet or menu finish first, or the screen reader drops the words. */
const WAIT_MS = 600;

/** Has the phone's screen reader say `message`, and returns what stops it before it is said. */
export function readOut(message: string): () => void {
  const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(message), WAIT_MS);
  return () => clearTimeout(timer);
}

/** The same on Android alone, for words the iPhone app leaves to VoiceOver. */
export function readOutOnAndroid(message: string) {
  if (Platform.OS === "android") readOut(message);
}

/** Reads `message` out when it appears; a new `occasion` reads the same words again. */
export function useReadOut(message: string | null, occasion: unknown = message) {
  useEffect(() => {
    if (message) return readOut(message);
    // `occasion` changes with every message, so the words are not read twice for one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [occasion]);
}

/** `useReadOut` on Android alone. TalkBack does not reliably read a live region that appears together with its words. */
export function useReadOutOnAndroid(message: string | null, occasion?: unknown) {
  useReadOut(Platform.OS === "android" ? message : null, occasion);
}
