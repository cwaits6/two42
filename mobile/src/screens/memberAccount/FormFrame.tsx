import { Stack, useRouter } from "expo-router";
import type { ReactNode } from "react";

import { FormTitle } from "@/ui/FormTitle";
import { Screen } from "@/ui/Screen";
import { stay, useFormBack } from "@/ui/useFormBack";

/** The page both forms share: a title and Cancel, which wait while `busy`. The send button is in the page, where it grows with the text. */
export function FormFrame({ title, busy = false, children }: { title: string; busy?: boolean; children: ReactNode }) {
  const router = useRouter();
  useFormBack(busy ? stay : null);
  return (
    <>
      <Stack.Screen options={{ title, gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {children}
      </Screen>
    </>
  );
}
