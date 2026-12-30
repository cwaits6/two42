import { requireOptionalNativeModule } from "expo";

/** `keyGone`: the phone deleted the key because its passcode was removed, so nothing opens the lock again. */
export type LockState = "none" | "locked" | "keyGone" | "unknown";

/** `code` is a fixed word, or the error's domain and number, never its text. */
export type LockOpened =
  | { result: "ok"; keys: Record<string, string> }
  | { result: "declined" }
  | { result: "interrupted" }
  | { result: "keyGone" }
  | { result: "failed"; code: string };

export type NativeLock = {
  /** Whether the phone has a passcode; `unknown` decides nothing. */
  passcode(): Promise<"set" | "none" | "unknown">;
  /**
   * Seals the person's two messages folders and `keys`, and asks for nothing. The readable files are
   * left for the caller to delete once this has answered. A failure throws and leaves everything as it was.
   */
  lock(profileId: string, lockedAt: string, keys: Record<string, string>): Promise<void>;
  /** `lockedAt` is the time the lock was made with; a changed one no longer opens it. Asks for nothing. */
  state(profileId: string): Promise<{ state: LockState; lockedAt?: string }>;
  /** Asks for Face ID, Touch ID or the passcode once, puts the opened files beside the lock and gives the keys back. */
  open(profileId: string, reason: string): Promise<LockOpened>;
  /** After `open`, once the keys are saved: moves the opened files into place, then deletes the lock. */
  finish(profileId: string): Promise<void>;
  /** Deletes what a call that was cut short left beside the lock. */
  tidy(profileId: string): Promise<void>;
  /** Deletes the lock and its key. */
  forget(profileId: string): Promise<void>;
};

/** Locks a signed-out person's messages. Null in a build without the module, which today is anything but an iPhone. */
export const nativeLock: NativeLock | null = requireOptionalNativeModule<NativeLock>("Two42Lock");
