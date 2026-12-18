// Unit tests never write log lines to the test output.
jest.mock("@/log", () => ({
  logError: jest.fn(() => "TESTREF1"),
  logWarn: jest.fn(() => "TESTREF1"),
  logInfo: jest.fn(() => "TESTREF1"),
}));

// Reanimated and its worklets need the native runtime, and their own mocks don't load under
// jest-expo's iOS resolution. This stands in for what the app uses: values set at once, no motion.
// A test turns Reduce Motion on with `globalThis.__reduceMotion = true`.
jest.mock("react-native-worklets", () => ({ scheduleOnRN: (run: (...args: unknown[]) => void, ...args: unknown[]) => run(...args) }));
jest.mock("react-native-reanimated", () => {
  const { View } = jest.requireActual("react-native");
  const builder = (): unknown => new Proxy({}, { get: () => () => builder() });
  const shared = <T,>(value: T) => {
    const box = { value, get: () => box.value, set: (next: T) => void (box.value = next) };
    return box;
  };
  return {
    __esModule: true,
    default: { View, createAnimatedComponent: <C,>(component: C) => component },
    useSharedValue: shared,
    useAnimatedStyle: () => ({}),
    withTiming: <T,>(value: T) => value,
    withSpring: <T,>(value: T) => value,
    interpolate: () => 0,
    Extrapolation: { CLAMP: "clamp" },
    ReduceMotion: { System: "system", Always: "always", Never: "never" },
    useReducedMotion: () => (globalThis as { __reduceMotion?: boolean }).__reduceMotion === true,
    FadeIn: builder(),
    FadeInDown: builder(),
  };
});
// The pan's config stays on the detector, so a test can call its callbacks as a swipe would.
jest.mock("react-native-gesture-handler", () => {
  const { createElement } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return {
    GestureHandlerRootView: View,
    GestureDetector: ({ gesture, children }: { gesture: unknown; children: unknown }) =>
      createElement(View, { testID: "gesture-detector", gesture }, children),
    usePanGesture: <C,>(config: C) => config,
    usePinchGesture: <C,>(config: C) => config,
    useTapGesture: <C,>(config: C) => config,
    useSimultaneousGestures: (...gestures: unknown[]) => gestures,
    useCompetingGestures: (...gestures: unknown[]) => gestures,
  };
});
