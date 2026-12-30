import { createStore } from "@/shared/store";

/** Whether the person's messages are locked on this phone, as last asked; null before the first answer. */
export const messagesLock = createStore<{ viewerId: string; state: "open" | "locked" } | null>(null);

/** Set by Restore my messages on Home, for Messages to start the restore it then opens on. */
export const restoreAsked = createStore<string | null>(null);

/** When the person signs out: another sign-in, by them too, is asked again. */
export function forgetLockAnswer(): void {
  messagesLock.set(null);
  restoreAsked.set(null);
}
