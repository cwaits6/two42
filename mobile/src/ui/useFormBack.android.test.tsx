import { renderHook } from "@testing-library/react-native";
import { BackHandler, Platform } from "react-native";

import { useFormBack } from "./useFormBack";

let mockFocused = true;
jest.mock("expo-router", () => ({
  useFocusEffect(effect: () => void | (() => void)) {
    jest.requireActual<typeof import("react")>("react").useEffect(() => (mockFocused ? effect() : undefined));
  },
}));

let listeners: (() => boolean | null | undefined)[] = [];
jest.spyOn(BackHandler, "addEventListener").mockImplementation((_name, listener) => {
  listeners.push(listener as () => boolean | null | undefined);
  return { remove: () => (listeners = listeners.filter((held) => held !== listener)) };
});
const os = Platform.OS;
beforeEach(() => {
  mockFocused = true;
  listeners = [];
  Platform.OS = "android";
});
afterAll(() => {
  Platform.OS = os;
});

type Props = { onBack: (() => void) | null };
const form = (onBack: Props["onBack"]) => renderHook((props: Props) => useFormBack(props.onBack), { initialProps: { onBack } });

it("runs the form's latest answer in place of going back", async () => {
  const [first, latest] = [jest.fn(), jest.fn()];
  const { rerender } = await form(first);
  await rerender({ onBack: latest });
  expect(listeners).toHaveLength(1);
  expect(listeners[0]()).toBe(true);
  expect([first.mock.calls.length, latest.mock.calls.length]).toEqual([0, 1]);
});

it("leaves Back alone with no answer, behind another page, and once closed", async () => {
  const { rerender, unmount } = await form(null);
  expect(listeners).toEqual([]);
  await rerender({ onBack: jest.fn() });
  expect(listeners).toHaveLength(1);
  mockFocused = false;
  await rerender({ onBack: jest.fn() });
  expect(listeners).toEqual([]);
  mockFocused = true;
  await rerender({ onBack: jest.fn() });
  await unmount();
  expect(listeners).toEqual([]);
});

it("does nothing on iPhone", async () => {
  Platform.OS = "ios";
  await form(jest.fn());
  expect(listeners).toEqual([]);
});
