import { act, render, screen } from "@testing-library/react-native";

import RootLayout from "@/app/_layout";

import { dialogRequests, showDialog } from "./dialog.android";

jest.mock("@/config", () => ({ ...jest.requireActual("@/config"), DEMO_MODE: true }));
jest.mock("./DialogHost", () => jest.requireActual("./DialogHost.android"));
jest.mock("@expo/ui/jetpack-compose/modifiers", () => new Proxy({}, { get: () => () => ({}) }));
jest.mock("@expo/ui/jetpack-compose", () => {
  const { createElement } = jest.requireActual("react");
  const { Text, View } = jest.requireActual("react-native");
  const box = ({ children }: { children?: unknown }) => createElement(View, null, children);
  return {
    Host: box, Column: box, FlowRow: box, TextButton: box,
    AlertDialog: Object.assign(box, { Text: box, ConfirmButton: box }),
    Text: ({ children }: { children: string }) => createElement(Text, null, children),
  };
});
jest.mock("expo-router", () => {
  const nothing = () => null;
  return { ...jest.requireActual("expo-router"), Stack: Object.assign(nothing, { Screen: nothing, Protected: nothing }) };
});
jest.mock("@/push/notifications", () => ({ forgetThisDevice: jest.fn(), resumeRegistration: jest.fn(), unregisterThisDevice: jest.fn() }));
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn(async () => true), hideAsync: jest.fn(async () => undefined) }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("@expo-google-fonts/inter", () => ({ useFonts: () => [true, null] }));
jest.mock("@/theme/appearanceChoice", () => ({ appearance: { start: async () => undefined } }));
jest.mock("./Icon", () => ({ useToolbarIconsLoaded: () => true }));
jest.mock("./ActionSheetHost", () => ({ ActionSheetHost: () => null }));
jest.mock("./stackOptions", () => ({ useStackOptions: () => ({}) }));
jest.mock("@/update/UpdateGate", () => ({ UpdateGate: () => null }));

it("is drawn over whatever page the app is on", async () => {
  await render(<RootLayout />);
  await act(async () => new Promise((done) => setTimeout(done, 50)));
  await act(async () => showDialog("Not saved", "Try again."));
  expect(screen.getByText("Not saved")).toBeTruthy();
  await act(async () => dialogRequests.get()[0].answer());
  expect(screen.queryByText("Not saved")).toBeNull();
});
