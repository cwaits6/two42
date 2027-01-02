import { createContext, createElement, useEffect, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

/** What a test sets before it draws a page, and reads after. Imports nothing of the app, so a module mock can load it. */
export const shell = {
  params: {} as Record<string, string>,
  window: { width: 390, height: 844, scale: 3, fontScale: 1 },
  member: { viewer: null as unknown, groups: [] as unknown[], reload: jest.fn(async () => {}), refreshing: false },
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), navigate: jest.fn() },
  /** The options the page last gave its top bar. */
  options: {} as Record<string, unknown>,
  search: {} as Record<string, unknown>,
  /** Ids made since the page was opened, so each page's are the same in every run. */
  ids: 0,
};

type ButtonProps = {
  children?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  hidden?: boolean;
  disabled?: boolean;
  destructive?: boolean;
};

/** A top bar button, or a choice of its menu, as a button on the page. */
function ToolbarButton({ children, onPress, accessibilityLabel, hidden, disabled, ...rest }: ButtonProps) {
  if (hidden) return null;
  const words = typeof children === "string" ? children : undefined;
  return createElement(
    Pressable,
    { accessibilityRole: "button", accessibilityLabel: accessibilityLabel ?? words, disabled, onPress, testID: "toolbar-button", ...rest },
    createElement(Text, null, words ?? ""),
  );
}

/** A top bar menu as a view that carries its name, with its choices in it. */
function ToolbarMenu({ children, hidden, ...rest }: { children?: ReactNode; hidden?: boolean }) {
  return hidden ? null : createElement(View, { testID: "toolbar-menu", ...rest }, children);
}

const Toolbar = Object.assign(
  ({ children, placement, ...rest }: { children?: ReactNode; placement?: string }) =>
    createElement(View, { testID: `toolbar-${placement}`, ...rest }, children),
  { Button: ToolbarButton, Menu: ToolbarMenu, MenuAction: ToolbarButton, View: () => null },
);

function StackScreen({ options }: { options?: Record<string, unknown> }) {
  if (options) shell.options = { ...shell.options, ...options };
  return createElement(View, { testID: "screen-options", ...{ options: options ?? {} } });
}

function SearchBar(props: Record<string, unknown>) {
  shell.search = props;
  return createElement(View, { testID: "search-bar", ...{ options: props } });
}

const navigation = { setOptions: () => {}, getParent: () => ({ setOptions: () => {} }), isFocused: () => true, getState: () => ({ routes: [] }) };

/** `expo-router` for a page drawn on its own. */
export const router = {
  Stack: Object.assign(() => null, { Screen: StackScreen, Toolbar, SearchBar }),
  Redirect: ({ href }: { href: unknown }) => createElement(View, { testID: "redirect", ...{ href } }),
  useRouter: () => shell.router,
  useNavigation: () => navigation,
  useLocalSearchParams: () => shell.params,
  useIsFocused: () => true,
  useFocusEffect(effect: () => void | (() => void)) {
    useEffect(() => effect(), [effect]);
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
  const { createStore } = jest.requireActual("@/shared/store");
  const group = createStore("c0000000-0000-0000-0000-00000000000a");
  const activeGroup = Object.assign(group, { allGroups: createStore(false), select: jest.fn(), showAll: jest.fn() });
  return { backend: createDemoBackend(), pushDevices: null, activeGroup, signInId: createStore("sign-in") };
}

export const crypto = {
  randomUUID: () => `id-${(shell.ids += 1)}`,
  getRandomValues: (values: Uint32Array) => values.fill(7),
};

/** A view that carries the props of a native one. */
export const nativeView = (testID: string) =>
  function NativeView(props: { children?: ReactNode }) {
    return createElement(View, { testID, ...props });
  };

/** `react-native-safe-area-context` with one set of insets, for its hooks and for a page that reads the context. */
export const safeArea = (insets: { top: number; bottom: number; left: number; right: number }) => ({
  SafeAreaInsetsContext: createContext(insets),
  useSafeAreaInsets: () => insets,
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: shell.window.width, height: shell.window.height }),
});

/** `expo-localization` for a phone set to the United States. */
export const localization = {
  useCalendars: () => CALENDARS,
  getCalendars: () => CALENDARS,
  useLocales: () => LOCALES,
  getLocales: () => LOCALES,
};
const CALENDARS = [{ firstWeekday: 1 }];
const LOCALES = [{ regionCode: "US", languageTag: "en-US" }];
