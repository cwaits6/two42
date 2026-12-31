import { Stack } from "expo-router";

import { useViewer } from "@/member/MemberContext";
import { PASSKEY_COPY } from "@/screens/passkeys/passkeyCopy";
import { PasskeyList } from "@/screens/passkeys/PasskeyList";

export default function PasskeysScreen() {
  const viewer = useViewer();
  return (
    <>
      <Stack.Screen options={{ title: PASSKEY_COPY.title }} />
      <PasskeyList viewer={viewer} />
    </>
  );
}
