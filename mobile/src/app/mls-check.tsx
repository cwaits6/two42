import { Directory, File, Paths } from "expo-file-system";
import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { DEMO_MODE, NO_KEYCHAIN } from "@/config";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { runScenarios, type Report } from "../../modules/two42-mls/src/scenarios";

// Two runs at once would share the scenarios' saved state and fail each
// other, so a screen opened while a run is going waits for that run.
let inFlight: Promise<Report> | null = null;

function failed(name: string): Report {
  return { passed: false, scenarios: [{ name, passed: false }], measurements: {} };
}

// The scenarios' store files live here for the length of a run. Emptied
// first, so a run that was cut short does not fail the next one.
async function runInScratchFolder(): Promise<Report> {
  const folder = new Directory(Paths.document, "mls-check-stores");
  try {
    if (folder.exists) folder.delete();
    folder.create();
  } catch {
    return failed("The scratch folder is writable");
  }
  try {
    return await runScenarios({
      noKeychain: NO_KEYCHAIN && Platform.OS === "ios",
      folder: folder.uri.replace(/\/+$/, ""),
      sizeOf: (path) => new File(path).size,
    });
  } finally {
    try {
      folder.delete();
    } catch {
      // The next run empties it.
    }
  }
}

function runOnce(): Promise<Report> {
  inFlight ??= runInScratchFolder()
    .catch(() => failed("The module loads"))
    .then((result) => {
      try {
        // Read back with `xcrun simctl get_app_container` when measuring.
        const file = new File(Paths.document, "mls-check.json");
        if (!file.exists) file.create();
        file.write(JSON.stringify(result));
      } catch {
        // The screen still shows the result.
      }
      return result;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/**
 * Test-only: runs the encryption module's scenarios on this device for the
 * simulator flow (.maestro/mls.yaml) and shows what passed and how long it
 * took. Only the CI demo build opens it, and nothing links to it.
 */
export default function MlsCheckScreen() {
  const [report, setReport] = useState<Report | null>(null);

  useEffect(() => {
    if (!DEMO_MODE) return;
    let current = true;
    void runOnce().then((result) => {
      if (current) setReport(result);
    });
    return () => {
      current = false;
    };
  }, []);

  if (!DEMO_MODE) return <Redirect href="/" />;
  return (
    <Screen>
      <Text variant="heading">Encryption check</Text>
      {report === null ? (
        <Text>Running</Text>
      ) : (
        <>
          <Text testID="mls-check-result">{report.passed ? "All scenarios passed" : "A scenario failed"}</Text>
          {report.scenarios.map((scenario) => (
            <Text key={scenario.name}>
              {scenario.passed ? "Passed" : "Failed"}: {scenario.name}
              {scenario.failure ? ` (${scenario.failure})` : ""}
            </Text>
          ))}
          {Object.entries(report.measurements).map(([name, value]) => (
            <Text key={name} variant="caption">
              {name}: {Math.round(value * 100) / 100}
            </Text>
          ))}
        </>
      )}
    </Screen>
  );
}
