import { useFonts } from "@expo-google-fonts/inter";
import { render } from "@testing-library/react-native";

import RootLayout from "@/app/_layout";

import { fonts } from "./tokens";

jest.mock("@/config", () => ({ ...jest.requireActual("@/config"), DEMO_MODE: true }));
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn(async () => true), hideAsync: jest.fn(async () => undefined) }));
jest.mock("@/push/notifications", () => ({
  forgetThisDevice: jest.fn(async () => undefined),
  resumeRegistration: jest.fn(),
  unregisterThisDevice: jest.fn(async () => true),
}));
// The layout draws nothing until its fonts load, so only the call is seen.
jest.mock("@expo-google-fonts/inter", () => ({
  ...jest.requireActual("@expo-google-fonts/inter"),
  useFonts: jest.fn(() => [false, null]),
}));

// Text in a font that was never loaded is drawn in the system font, with no error.
it("loads every font the theme names when the app starts", async () => {
  await render(<RootLayout />);
  const loaded = jest.mocked(useFonts).mock.calls[0]?.[0];
  expect(Object.keys(loaded as object).sort()).toEqual(Object.values(fonts).sort());
});
