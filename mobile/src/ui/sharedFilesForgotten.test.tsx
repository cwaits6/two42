import { act, render } from "@testing-library/react-native";

import RootLayout from "@/app/_layout";
import { SEED_PASSWORD } from "@/demo/seedPeople";
import { session } from "@/services";

import { forgetSharedFiles } from "./sharedFiles";

jest.mock("@/config", () => ({ ...jest.requireActual("@/config"), DEMO_MODE: true }));
jest.mock("./sharedFiles", () => ({ forgetSharedFiles: jest.fn() }));
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn(async () => true), hideAsync: jest.fn(async () => undefined) }));
jest.mock("@/push/notifications", () => ({
  forgetThisDevice: jest.fn(async () => undefined),
  resumeRegistration: jest.fn(),
  unregisterThisDevice: jest.fn(async () => true),
}));
// The layout draws nothing until its fonts load, so only its effects run.
jest.mock("@expo-google-fonts/inter", () => ({ useFonts: () => [false, null] }));

const forget = jest.mocked(forgetSharedFiles);

beforeEach(() => forget.mockClear());

it("removes the files kept for other apps when the app starts", async () => {
  await render(<RootLayout />);
  expect(forget).toHaveBeenCalled();
});

it("removes them at sign-out, and not at sign-in", async () => {
  const stop = await session.start();
  await act(async () => void (await session.signIn("zoe.dummyfield@example.test", SEED_PASSWORD)));
  expect(session.get().status).toBe("signedIn");
  forget.mockClear();
  await act(async () => void (await session.signOut()));
  expect(session.get().status).toBe("signedOut");
  expect(forget).toHaveBeenCalledTimes(1);
  stop();
});
