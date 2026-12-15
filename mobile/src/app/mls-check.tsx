import { File, Paths } from "expo-file-system";
import { Redirect } from "expo-router";
import { useEffect, useState } from "react";

import { DEMO_MODE } from "@/config";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { runScenarios, type Report } from "../../modules/two42-mls/src/scenarios";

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
    void runScenarios()
      .catch((): Report => ({ passed: false, scenarios: [{ name: "The module loads", passed: false }], measurements: {} }))
      .then((result) => {
        try {
          // Read back with `xcrun simctl get_app_container` when measuring.
          const file = new File(Paths.document, "mls-check.json");
          if (!file.exists) file.create();
          file.write(JSON.stringify(result));
        } catch {
          // The screen still shows the result.
        }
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
