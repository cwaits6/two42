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
  /** What the page set on its bar outside those options. */
  bar: {} as Record<string, unknown>,
  /** Whether the page is the one on screen, as the router tells it. */
  focused: true,
  preventRemove: false,
};

type ButtonProps = { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string; hidden?: boolean; disabled?: boolean; icon?: unknown };

/** A top bar's button as a button on the page. */
function ToolbarButton({ children, onPress, accessibilityLabel, hidden, disabled, icon: _icon, ...rest }: ButtonProps) {
  if (hidden) return null;
  return createElement(
    Pressable,
    { accessibilityRole: "button", accessibilityLabel: accessibilityLabel ?? String(children), disabled, onPress, testID: "toolbar-button", ...rest },
    createElement(Text, null, children),
  );
}

/** A top bar's menu, its choices always showing. */
function ToolbarMenu({ children, hidden, icon: _icon, ...rest }: ButtonProps) {
  return hidden ? null : createElement(View, { testID: "toolbar-menu", ...rest }, children);
}

const Toolbar = Object.assign(
  ({ children, ...rest }: { children?: ReactNode; placement?: string }) => createElement(View, { testID: "toolbar", ...rest }, children),
  { Button: ToolbarButton, Menu: ToolbarMenu, MenuAction: ToolbarButton, View: ({ children }: { children?: ReactNode }) => children },
);

function StackScreen({ options }: { options?: Record<string, unknown> }) {
  if (options) shell.options = options;
  return createElement(View, { testID: "screen-options", ...{ options: options ?? {} } });
}

function SearchBar(props: Record<string, unknown>) {
  shell.search = props;
  return createElement(View, { testID: "search-bar", ...{ options: props } });
}

const navigation = { setOptions: (options: Record<string, unknown>) => void Object.assign(shell.bar, options) };

/** `expo-router` for a page drawn on its own. */
export const router = {
  Stack: Object.assign(() => null, { Screen: StackScreen, Toolbar, SearchBar }),
  Redirect: () => null,
  router: shell.router,
  useRouter: () => shell.router,
  useNavigation: () => navigation,
  useRoute: () => ({ key: "page" }),
  useLocalSearchParams: () => shell.params,
  useIsFocused: () => shell.focused,
  useFocusEffect(effect: () => void | (() => void)) {
    useEffect(() => effect(), [effect]);
  },
  usePreventRemove(on: boolean) {
    shell.preventRemove = on;
  },
};

const NOT_THE_CLOCK = [
  "hrtime", "nextTick", "performance", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback",
  "cancelIdleCallback", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout",
] as const;

export const SELF = "a0000000-0000-0000-0000-000000000111";

/** The fixture backend on one fixed morning, since its dates are worked out from now. */
export function fixtureServices() {
  jest.useFakeTimers({ now: new Date("2026-12-17T15:00:00Z"), doNotFake: [...NOT_THE_CLOCK] });
  const { createDemoBackend } = jest.requireActual("@/demo/backend");
  const signedIn = { status: "signedIn", userId: SELF, recovering: false };
  return {
    backend: createDemoBackend(),
    account: {
      signInEmail: jest.fn(async () => "henry.mockingham@example.test"),
      changePassword: jest.fn(async () => ({ ok: false, message: "Couldn't save that." })),
      changeEmail: jest.fn(async () => ({ ok: false, message: "Couldn't save that." })),
    },
    session: { get: () => signedIn, subscribe: () => () => {}, signOut: jest.fn(async () => ({ ok: true })), forgetHere: jest.fn() },
    pushDevices: { settings: jest.fn(async () => ({ messages: true })), saveSettings: jest.fn(async () => ({ ok: true })) },
  };
}

/** A view that carries the props of a native one. */
export const nativeView = (testID: string) =>
  function NativeView(props: { children?: ReactNode }) {
    return createElement(View, { testID, ...props });
  };
