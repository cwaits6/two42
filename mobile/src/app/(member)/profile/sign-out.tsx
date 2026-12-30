import { Stack, useRouter } from "expo-router";
import { useState } from "react";

import { useViewer } from "@/member/MemberContext";
import { SignOut } from "@/screens/account/SignOut";

/** Profile › Sign out, on a phone that holds the person's messages. */
export default function ProfileSignOut() {
  const viewer = useViewer();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Stack.Screen options={{ title: "Sign out", gestureEnabled: !busy, headerBackVisible: !busy }} />
      <SignOut userId={viewer.userId} onBusy={setBusy} onCancel={() => router.back()} />
    </>
  );
}
