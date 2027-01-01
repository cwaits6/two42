import { Stack } from "expo-router";

import { useStacked } from "./AdaptiveRow";
import { BarTitle } from "./BarTitle";
import { Text } from "./Text";

const NoTitle = () => null;

/** In the top bar while its buttons leave room; at large text, where they grow into it, a heading on the page. */
export function FormTitle({ title }: { title: string }) {
  const onPage = useStacked();
  return (
    <>
      <Stack.Screen options={{ headerTitle: onPage ? NoTitle : BarTitle }} />
      {onPage ? <Text variant="title">{title}</Text> : null}
    </>
  );
}
