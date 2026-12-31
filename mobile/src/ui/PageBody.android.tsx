import { ScrollView, StyleSheet } from "react-native";

import { KeyboardSpace } from "./KeyboardSpace";
import type { PageBodyProps } from "./PageBody";

/**
 * The same page in a scroll view, clear of the system bars. Its content grows
 * to the page, so it sits where the iPhone's does, and it scrolls when the
 * phone's largest text makes it taller than a small phone.
 */
export function PageBody({ style, children }: PageBodyProps) {
  // `flex` would hold the content to the page's height, and the ground belongs to the whole page.
  const { flex: _flex, backgroundColor, ...content } = StyleSheet.flatten(style) ?? {};
  return (
    <KeyboardSpace top>
      <ScrollView style={[styles.page, { backgroundColor }]} contentContainerStyle={[content, styles.content]}>
        {children}
      </ScrollView>
    </KeyboardSpace>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 }, content: { flexGrow: 1 } });
