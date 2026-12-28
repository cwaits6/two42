import { useRouter } from "expo-router";
import { useEffect, useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { session } from "@/services";
import { INVITE_INVALID_TITLE } from "@/shared/invites";
import { useStore } from "@/shared/store";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

export function useSignedIn(): boolean {
  return useStore(session).status === "signedIn";
}

/** False once the screen is gone, so a request that finishes after the member left does not navigate. */
export function useMounted(): { readonly current: boolean } {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

/** A link page's title and the sentence under it, as the web page heads it. */
export function LinkHeading({ title, kicker }: { title: string; kicker?: string }) {
  const colors = useColors();
  return (
    <View style={styles.heading}>
      <Text variant="title" accessibilityRole="header">
        {title}
      </Text>
      {kicker ? (
        <Text variant="body" color={colors.subtle}>
          {kicker}
        </Text>
      ) : null}
    </View>
  );
}

/** A refusal or failure under a form, read out as soon as it appears. */
export function FormError({ message }: { message: string | null }) {
  const colors = useColors();
  if (!message) return null;
  return (
    <Text variant="body" color={colors.danger} accessibilityRole="alert" accessibilityLiveRegion="polite">
      {message}
    </Text>
  );
}

/** "Already have an account? Sign in", for someone signed out. */
export function SignInInstead() {
  const colors = useColors();
  const router = useRouter();
  return (
    <View style={styles.alt}>
      <Text variant="body" color={colors.subtle}>
        Already have an account?
      </Text>
      <Button kind="secondary" label="Sign in" onPress={() => router.push("/sign-in")} testID="link-sign-in" />
    </View>
  );
}

/** Home for someone signed in, sign-in for someone who isn't: the way out of a link page opened on its own. */
export function GoHome() {
  const router = useRouter();
  const signedIn = useSignedIn();
  return signedIn ? (
    <Button kind="secondary" label="Go to Home" onPress={() => router.replace("/")} />
  ) : (
    <SignInInstead />
  );
}

/** The one dead-link page for invite and setup links, whatever made the link dead. */
export function InvalidLink({ help }: { help: string }) {
  return (
    <>
      <LinkHeading title={INVITE_INVALID_TITLE} kicker={help} />
      <GoHome />
    </>
  );
}

/** "Invited as" and the household, as the household invite page shows them. */
export function InvitedAs({ name, familyName }: { name: string; familyName: string | null }) {
  const colors = useColors();
  return (
    <Card style={styles.invited}>
      <Text variant="body" color={colors.subtle}>
        Invited as
      </Text>
      <Text variant="bodyStrong">{name}</Text>
      {familyName ? (
        <Text variant="body" color={colors.subtle}>
          {`${familyName} household`}
        </Text>
      ) : null}
    </Card>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return <View style={styles.notice} accessibilityLiveRegion="polite">{children}</View>;
}

/** Stated wherever someone asks for or creates an account, as on the web. */
export function AccountAgeNotice() {
  const colors = useColors();
  return (
    <Text variant="callout" color={colors.subtle}>
      You must be 13 or older to have an account.
    </Text>
  );
}

const styles = StyleSheet.create({
  heading: { gap: space.sm },
  alt: { gap: space.sm },
  invited: { gap: space.xs },
  notice: { gap: space.md },
});
