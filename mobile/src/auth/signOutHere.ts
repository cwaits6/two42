import { Alert } from "react-native";

import { session } from "@/services";

/** Signs out of this phone, telling the member when its notifications couldn't be stopped. */
export async function signOutHere(): Promise<void> {
  const result = await session.signOut();
  if (!result.ok) Alert.alert("Signed out", result.message);
}
