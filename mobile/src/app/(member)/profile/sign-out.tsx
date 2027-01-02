import { Stack, useRouter } from "expo-router";
import { useState } from "react";

import { useViewer } from "@/member/MemberContext";
import { SignOut } from "@/screens/account/SignOut";
import { arrowWhile } from "@/screens/useHoldForm";
import { pageTitle } from "@/ui/pageTitle";

/** Profile › Sign out, on a phone that holds the person's messages. */
export default function ProfileSignOut() {
  const viewer = useViewer();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Stack.Screen options={{ ...pageTitle("Sign out"), gestureEnabled: !busy, ...arrowWhile(busy) }} />
      <SignOut userId={viewer.userId} onBusy={setBusy} onCancel={() => router.back()} />
    </>
  );
}
