import { Redirect } from "expo-router";
import { useEffect } from "react";

import { DEMO_MODE } from "@/config";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";
import { setDemoMinimum } from "@/update/minimum";
import { updateCheck } from "@/update/updateCheck";

// Above any version the app will carry, so the check always answers "update".
const UNREACHABLE_MINIMUM = "9999.0.0";

/**
 * Test-only: makes the demo build's version check answer "too old", so the
 * simulator flow (.maestro/update.yaml) can see the update screen with no
 * server. Only the CI demo build opens it, and nothing links to it.
 */
export default function UpdateCheckScreen() {
  useEffect(() => {
    if (!DEMO_MODE) return;
    setDemoMinimum(UNREACHABLE_MINIMUM);
    // A check already running read the old value, so ask once more after it.
    void updateCheck.check().then(() => updateCheck.check());
  }, []);

  if (!DEMO_MODE) return <Redirect href="/" />;
  return (
    <Screen>
      <Text>Checking</Text>
    </Screen>
  );
}
