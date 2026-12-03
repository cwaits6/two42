import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { session } from "@/services";
import { useStore } from "@/shared/store";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

const DONE = {
  emailChanged: { title: "Email changed", body: "You now sign in with your new address." },
  emailConfirmedOne: {
    title: "One link opened",
    body: "Now open the link we sent to your other address. The change happens once you open both.",
  },
} as const;

/** Where the password reset and email change emails send the member back into the app. */
export default function AuthCallback() {
  const url = Linking.useLinkingURL();
  const router = useRouter();
  const signedIn = useStore(session).status === "signedIn";
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<keyof typeof DONE | null>(null);
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!url || handled.current === url) return;
    handled.current = url;
    setError(null);
    setDone(null);
    void session.openAuthLink(url).then((result) => {
      if (!result.ok) setError(result.message);
      else if (result.next === "setPassword") router.replace("/update-password");
      else setDone(result.next);
    });
  }, [url, router]);

  return (
    <View style={styles.page}>
      {done ? (
        <>
          <Text variant="title">{DONE[done].title}</Text>
          <Text variant="body" color={colors.subtle}>
            {DONE[done].body}
          </Text>
          {signedIn ? (
            <Button label="Go to Home" onPress={() => router.replace("/")} />
          ) : (
            <Button label="Go to sign in" onPress={() => router.replace("/sign-in")} />
          )}
        </>
      ) : error ? (
        <>
          <Text variant="title">Link expired</Text>
          <Text variant="body" color={colors.subtle}>
            {error}
          </Text>
          {/* The reset form is open only to signed-out members. */}
          {signedIn ? (
            <Button label="Go to Home" onPress={() => router.replace("/")} />
          ) : (
            <Button label="Send a new link" onPress={() => router.replace("/forgot-password")} />
          )}
        </>
      ) : (
        <Text variant="body" color={colors.muted}>
          Opening your link…
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: "center", padding: space.xl, gap: space.lg, backgroundColor: colors.paper },
});
