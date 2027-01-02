import { router } from "expo-router";

import { logWarn } from "@/log";
import { showDialog } from "@/screens/churchAdmin/dialog";
import { backend, session } from "@/services";

/** Whether signing out needs its page: this phone holds the person's messages, and the page says what happens to them. */
export async function needsSignOutPage(): Promise<boolean> {
  const state = session.get();
  if (state.status !== "signedIn") return false;
  try {
    return (await backend.signOutChoice(state.userId)) !== "none";
  } catch (error) {
    // The page tries again. Without it, a phone with no passcode would delete messages the person was never told about.
    logWarn("Messages on this phone not checked before sign-out", error, { route: "/sign-out" });
    return true;
  }
}

/** Signs out of this phone, or opens the page that says what happens to the person's messages first. */
export async function signOutHere(): Promise<void> {
  if (await needsSignOutPage()) router.push("/sign-out");
  else await signOutNow();
}

/**
 * Signs out at once, telling the member when this phone's notifications couldn't be stopped. Their messages
 * stay locked on the phone unless `deleteMessages`, which they chose or were told of on the sign-out page.
 */
export async function signOutNow(options: { deleteMessages?: boolean } = {}): Promise<void> {
  const result = await session.signOut(options);
  if (!result.ok) showDialog("Signed out", result.message);
}
