import { Redirect, Stack } from "expo-router";
import { StyleSheet } from "react-native";

import { signOutHere } from "@/auth/signOutHere";
import { ReadError } from "@/data/backend";
import { logError } from "@/log";
import { useMember } from "@/member/MemberContext";
import { needsSetup } from "@/member/needsSetup";
import { SetupProvider, type SetupStart } from "@/screens/setup/SetupContext";
import { SETUP_STEPS } from "@/screens/setupForm";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { PageBody } from "@/ui/PageBody";
import { Failed, Loading } from "@/ui/States";
import { useStackOptions } from "@/ui/stackOptions";

const ROUTE = "/setup";

/** First-time setup: one stack, a screen per step, sharing one draft. */
export default function SetupLayout() {
  const colors = useColors();
  const { viewer } = useMember();
  const options = useStackOptions();
  const { state, reload } = useLoad(
    async (): Promise<SetupStart | null> => {
      if (!viewer) return null;
      const [own, records, user] = await Promise.all([
        backend.ownProfile(viewer),
        backend.ownProfileRecords(viewer),
        backend.auth.getUser(),
      ]);
      if (!own) throw new ReadError(logError("Own profile missing in setup", { code: "no_rows" }, { route: ROUTE }));
      const household = await backend.ownHousehold(viewer, own.profile);
      return {
        viewer,
        profile: own.profile,
        email: user.data.user?.email ?? "",
        householdName: household?.family_name ?? null,
        records,
      };
    },
    [viewer?.userId],
    ROUTE,
  );

  // Finish setup rereads the member; once that read says setup is done, the app opens Home.
  if (!needsSetup(viewer)) return <Redirect href="/" />;

  if (state.status !== "ready" || !state.data) {
    return (
      <PageBody style={[styles.page, { backgroundColor: colors.paper }]}>
        {state.status === "failed" ? (
          <>
            <Failed what="your profile" reference={state.reference} onRetry={reload} />
            <Button kind="plain" label="Sign out" onPress={() => void signOutHere()} />
          </>
        ) : (
          <Loading rows={2} label="Loading your profile" />
        )}
      </PageBody>
    );
  }

  return (
    <SetupProvider start={state.data}>
      <Stack screenOptions={options}>
        <Stack.Screen name="index" options={{ title: SETUP_STEPS[0] }} />
        <Stack.Screen name="gender" options={{ title: SETUP_STEPS[1] }} />
        <Stack.Screen name="contact" options={{ title: SETUP_STEPS[2] }} />
        <Stack.Screen name="household" options={{ title: SETUP_STEPS[3] }} />
        <Stack.Screen name="work" options={{ title: SETUP_STEPS[4] }} />
        <Stack.Screen name="add-person" options={{ presentation: "modal" }} />
      </Stack>
    </SetupProvider>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: "center", padding: space.xl, gap: space.lg },
});
