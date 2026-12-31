import { render, screen } from "@testing-library/react-native";
import { type ReactElement, type ReactNode } from "react";
import * as ReactNative from "react-native";

import MemberLayout from "@/app/(member)/_layout";
import { palette } from "@/theme/palette";

type Props = {
  screenOptions?: { contentStyle?: object };
  children?: ReactNode;
  name?: string;
  options?: { contentStyle?: object };
  screenLayout?: (screen: { route: { name: string }; children: ReactElement }) => ReactElement;
};

const mockOptions: Record<string, Props["options"]> = {};
let mockStack: Props["screenOptions"];
jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("@/theme/useColors", () => jest.requireActual("@/theme/useColors.android"));
jest.mock("expo-router", () => {
  const { Children } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  const { Text } = jest.requireActual("@/ui/Text");
  const nothing = () => null;
  const screens = (children: ReactNode): Props[] =>
    Children.toArray(children).flatMap(({ props }: ReactElement<Props>) => (props.name ? [props] : screens(props.children)));
  // Every screen at once, each in the layout the navigator would give it.
  const Stack = ({ children, screenLayout, screenOptions }: Props) => {
    mockStack = screenOptions;
    return screens(children).map(({ name = "", options }) => {
      mockOptions[name] = options;
      const page = <Text key={name}>{name}</Text>;
      return screenLayout ? <View key={name}>{screenLayout({ route: { name }, children: page })}</View> : page;
    });
  };
  return {
    Stack: Object.assign(Stack, { Screen: nothing, Protected: nothing }),
    usePathname: () => "/",
    useRouter: () => ({ push: jest.fn() }),
  };
});
jest.mock("expo-notifications", () => ({
  getLastNotificationResponse: () => null,
  addNotificationResponseReceivedListener: () => ({ remove: jest.fn() }),
}));
jest.mock("@/push/notifications", () => ({ shouldExplain: async () => false, syncRegistration: async () => {} }));
jest.mock("@/push/routing", () => ({ openTap: jest.fn() }));
jest.mock("@/services", () => ({
  activeGroup: {},
  pushDevices: null,
  backend: { passkeys: { forgetSignIn: jest.fn() } },
  session: { takePasswordSignIn: () => false },
  signInId: jest.requireActual("@/shared/store").createStore(null),
}));
jest.mock("@/member/MemberContext", () => ({
  MemberProvider: ({ children }: { children: ReactNode }) => children,
  useMember: () => ({ viewer: null, groups: [] }),
}));

const LIGHT = [
  "g/[groupId]",
  "switch-group",
  "subscribe-calendar",
  "profile",
  "find-a-group",
  "report",
  "event-message",
  "event-item",
  "event-item-assign",
];

it("keeps only the pages not laid out for dark yet light on a dark Android phone, ground and controls both", async () => {
  jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("dark");
  await render(<MemberLayout />);
  const names = Object.keys(mockOptions);
  expect(names).toEqual(expect.arrayContaining(["index", "setup", "pending", "no-group", "notifications-intro"]));
  const drawnLight = names.filter((name) => ReactNative.StyleSheet.flatten(screen.getByText(name).props.style).color === palette.light.espresso);
  expect(drawnLight.sort()).toEqual([...LIGHT].sort());
  for (const name of LIGHT) expect(mockOptions[name]?.contentStyle).toEqual({ backgroundColor: palette.light.paper });
  expect(mockStack?.contentStyle).toEqual({ backgroundColor: palette.dark.paper });
  expect(screen.getByText("setup")).toHaveStyle({ color: palette.dark.espresso });
});
