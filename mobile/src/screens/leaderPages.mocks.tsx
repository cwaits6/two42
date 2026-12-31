import { createElement, useEffect, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

/** What a test sets before it draws a page, and reads after. Imports nothing of the app, so a module mock can load it. */
export const shell = {
  params: {} as Record<string, string>,
  window: { width: 390, height: 844, scale: 3, fontScale: 1 },
  member: { viewer: null as unknown, groups: [] as unknown[], reload: () => {}, refreshing: false },
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), navigate: jest.fn() },
  /** The options the page last gave its top bar. */
  options: {} as Record<string, unknown>,
  search: {} as Record<string, unknown>,
  /** Whether the page's focus effects run, as they do on a phone. */
  focused: true,
  preventRemove: null as null | { on: boolean; ask: (event: { repeat: () => void }) => void },
};

type ButtonProps = { children?: string; onPress?: () => void; accessibilityLabel?: string; hidden?: boolean; disabled?: boolean };

/** The top bar's buttons as buttons on the page, and its options as a view that carries them. */
function ToolbarButton({ children, onPress, accessibilityLabel, hidden, disabled, ...rest }: ButtonProps) {
  if (hidden) return null;
  return createElement(
    Pressable,
    { accessibilityRole: "button", accessibilityLabel: accessibilityLabel ?? children, disabled, onPress, testID: "toolbar-button", ...rest },
    createElement(Text, null, children ?? ""),
  );
}

const Toolbar = Object.assign(({ children, placement }: { children?: ReactNode; placement?: string }) => createElement(View, { testID: `toolbar-${placement}` }, children), {
  Button: ToolbarButton,
  View: () => null,
});

function StackScreen({ options }: { options?: Record<string, unknown> }) {
  if (options) shell.options = options;
  return createElement(View, { testID: "screen-options", ...{ options: options ?? {} } });
}

function SearchBar(props: Record<string, unknown>) {
  shell.search = props;
  return createElement(View, { testID: "search-bar", ...{ options: props } });
}

/** `expo-router` for a page drawn on its own. */
export const router = {
  Stack: Object.assign(() => null, { Screen: StackScreen, Toolbar, SearchBar }),
  Redirect: () => null,
  useRouter: () => shell.router,
  useNavigation: () => ({ getParent: () => ({ setOptions: () => {} }) }),
  useLocalSearchParams: () => shell.params,
  useIsFocused: () => true,
  useFocusEffect(effect: () => void | (() => void)) {
    useEffect(() => (shell.focused ? effect() : undefined), [effect]);
  },
  usePreventRemove(on: boolean, ask: (event: { repeat: () => void }) => void) {
    shell.preventRemove = { on, ask };
  },
};

const NOT_THE_CLOCK = [
  "hrtime", "nextTick", "performance", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback",
  "cancelIdleCallback", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout",
] as const;

/** The fixture backend on one fixed morning, since its dates are worked out from now. */
export function fixtureServices() {
  jest.useFakeTimers({ now: new Date("2026-12-17T15:00:00Z"), doNotFake: [...NOT_THE_CLOCK] });
  const { createDemoBackend } = jest.requireActual("@/demo/backend");
  return { backend: createDemoBackend(), pushDevices: null };
}

/** A view that carries the props of a native one. */
export const nativeView = (testID: string) =>
  function NativeView(props: { children?: ReactNode }) {
    return createElement(View, { testID, ...props });
  };
