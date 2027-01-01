import { Stack } from "expo-router";

import { useViewer } from "@/member/MemberContext";
import { PASSKEY_COPY } from "@/screens/passkeys/passkeyCopy";
import { PasskeyList } from "@/screens/passkeys/PasskeyList";
import { pageTitle } from "@/ui/pageTitle";

export default function PasskeysScreen() {
  const viewer = useViewer();
  return (
    <>
      <Stack.Screen options={pageTitle(PASSKEY_COPY.title)} />
      <PasskeyList viewer={viewer} />
    </>
  );
}
