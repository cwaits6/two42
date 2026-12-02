import type { ConfigContext, ExpoConfig } from "expo/config";

/** The build-time switch for the fixture backend used by the simulator checks in CI. */
const DEMO_MODE_VAR = "EXPO_PUBLIC_DEMO_MODE";

/**
 * Throws when the fixture backend is requested for an EAS build. EAS sets
 * EAS_BUILD_PROFILE (and EAS_BUILD) on every build it runs, local or cloud,
 * so only a plain `expo prebuild` or `expo export` can carry the demo switch.
 */
function assertDemoModeAllowed(env: Record<string, string | undefined>): void {
  if (!env[DEMO_MODE_VAR]) return;
  if (env.EAS_BUILD || env.EAS_BUILD_PROFILE) {
    throw new Error(`${DEMO_MODE_VAR} is for CI simulator builds only; unset it for EAS builds.`);
  }
}

// The demo build is CI-only: refuse it in any EAS build, so a store binary can
// never ship the fixture backend.
assertDemoModeAllowed(process.env);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "two42",
  slug: "two42",
  scheme: "two42",
  version: "0.1.0",
  orientation: "default",
  icon: "./assets/icon.png",
  userInterfaceStyle: "light",
  ios: {
    bundleIdentifier: "app.two42.mobile",
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      // Phones stay portrait; iPad and the large foldable screen rotate.
      UISupportedInterfaceOrientations: ["UIInterfaceOrientationPortrait"],
      "UISupportedInterfaceOrientations~ipad": [
        "UIInterfaceOrientationPortrait",
        "UIInterfaceOrientationPortraitUpsideDown",
        "UIInterfaceOrientationLandscapeLeft",
        "UIInterfaceOrientationLandscapeRight",
      ],
    },
  },
  android: {
    package: "app.two42.mobile",
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    [
      "expo-splash-screen",
      {
        backgroundColor: "#F4EEE2",
        image: "./assets/splash-icon.png",
        imageWidth: 120,
      },
    ],
    [
      "expo-notifications",
      {
        color: "#B85C38",
      },
    ],
    [
      "expo-calendar",
      {
        calendarPermission: "two42 adds events you choose to your calendar.",
        // addToCalendar asks for write-only access, which iOS 17 refuses without its own usage string.
        writeOnlyAccess: true,
        writeOnlyCalendarPermission: "two42 adds events you choose to your calendar.",
        remindersPermission: false,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "two42 uses the photo you choose as your profile photo.",
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
  ],
  // `eas init` gives the project id; push tokens need it.
  extra: process.env.EAS_PROJECT_ID ? { eas: { projectId: process.env.EAS_PROJECT_ID } } : {},
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
});
