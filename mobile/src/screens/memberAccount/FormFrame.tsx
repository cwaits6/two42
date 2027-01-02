import { Stack, useRouter } from "expo-router";
import type { ReactNode } from "react";

import { useHoldBack } from "@/screens/churchAdmin/useHoldBack";
import { Screen } from "@/ui/Screen";

/** The page both forms share: a title and Cancel, which wait while `busy`. The send button is in the page, where it grows with the text. */
export function FormFrame({ title, busy = false, children }: { title: string; busy?: boolean; children: ReactNode }) {
  const router = useRouter();
  useHoldBack(busy);
  return (
    <>
      <Stack.Screen options={{ title, gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>{children}</Screen>
    </>
  );
}
