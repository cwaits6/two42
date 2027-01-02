import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { SignOut } from "@/screens/account/SignOut";
import { arrowWhile } from "@/screens/useHoldForm";
import { session } from "@/services";
import { useStore } from "@/shared/store";

/** Sign out from a page outside the member's own, such as an invite link; Profile has its own copy of this page. */
export default function SignOutPage() {
  const router = useRouter();
  const state = useStore(session);
  const [busy, setBusy] = useState(false);
  const userId = state.status === "signedIn" ? state.userId : null;
  useEffect(() => {
    if (userId) return;
    // Once signed out, after the screens that needed the sign-in are gone from under this one.
    const timer = setTimeout(() => (router.canGoBack() ? router.back() : router.replace("/sign-in")), 0);
    return () => clearTimeout(timer);
  }, [userId, router]);
  return (
    <>
      <Stack.Screen options={{ title: "Sign out", gestureEnabled: !busy, ...arrowWhile(busy) }} />
      {userId ? <SignOut userId={userId} onBusy={setBusy} onCancel={() => (router.canGoBack() ? router.back() : router.replace("/"))} /> : null}
    </>
  );
}
