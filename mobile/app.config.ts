import type { ConfigContext, ExpoConfig } from "expo/config";

// Expo loads this file alone and cannot follow an import into src/, so the
// palette's values are repeated here; app.config.test.ts fails when they differ.
const PAPER = { light: "#F4EEE2", dark: "#0A0A0B" };
const CLAY = "#B85C38";
const PHOTOS_PERMISSION = "two42 uses the photos you choose as your profile photo, as an event's cover photo or in Messages.";
// The note it describes is written on iPhone only once the app has the contacts-notes entitlement.
const CONTACTS_PERMISSION =
  "two42 adds people you choose to your contacts. When you save someone, two42 adds a short note to that new contact saying it was added from two42, on what date, and which group and church the person is in. two42 never reads your existing contacts or their notes.";

/** The build-time switch for the fixture backend used by the simulator checks in CI. */
const DEMO_MODE_VAR = "EXPO_PUBLIC_DEMO_MODE";

/** The build-time switch that fails every draw of an Android toolbar icon, to show the images that ship in the app. */
const NO_TOOLBAR_DRAW_VAR = "EXPO_PUBLIC_NO_TOOLBAR_DRAW";

/** The build-time switch of `npm run measure:pages`, which delays every request. */
const MEASURE_VAR = "EXPO_PUBLIC_MEASURE";

export const EAS_PROJECT_ID = "9d3eae0c-2583-4c14-9d97-a918880bc22b";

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

/** Throws when page measuring is turned on for an EAS build. */
function assertMeasureAllowed(env: Record<string, string | undefined>): void {
  if (!env[MEASURE_VAR]) return;
  if (env.EAS_BUILD || env.EAS_BUILD_PROFILE) {
    throw new Error(`${MEASURE_VAR} is for local builds only; unset it for EAS builds.`);
  }
}

/** Throws when toolbar icon drawing is turned off for an EAS build, where every tester and store build comes from. */
function assertToolbarDrawAllowed(env: Record<string, string | undefined>): void {
  if (!env[NO_TOOLBAR_DRAW_VAR]) return;
  if (env.EAS_BUILD || env.EAS_BUILD_PROFILE) {
    throw new Error(`${NO_TOOLBAR_DRAW_VAR} is for tests and local builds only; unset it for EAS builds.`);
  }
}

/**
 * The development variant is its own app on the phone: a separate bundle ID,
 * name and link scheme, so a build from a Mac never replaces the TestFlight app.
 */
const IS_DEV_VARIANT = process.env.EXPO_PUBLIC_APP_VARIANT === "development";
const BUNDLE_ID = IS_DEV_VARIANT ? "app.two42.mobile.dev" : "app.two42.mobile";

/** The host of an https EXPO_PUBLIC_API_URL; undefined for any other value. */
function httpsHost(env: Record<string, string | undefined>): string | undefined {
  try {
    const url = new URL(env.EXPO_PUBLIC_API_URL ?? "");
    return url.protocol === "https:" && url.hostname ? url.hostname : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The universal link domain: the host of the web app the build talks to, which
 * must be its one canonical host, never a church's own. Only an https origin
 * can carry an association, and the fixture build opens its links by scheme.
 */
export function associatedDomains(env: Record<string, string | undefined>): string[] | undefined {
  if (env[DEMO_MODE_VAR]) return undefined;
  const host = httpsHost(env);
  // webcredentials: lets the app make and use the person's passkey for this host, and AutoFill offer a Messages key an earlier version saved.
  return host ? [`applinks:${host}`, `webcredentials:${host}`] : undefined;
}

/** An id's shape: in a pathPattern "." is any one character. */
const ID = "........-....-....-....-............";

/**
 * The links the Android app opens, on the same host as associatedDomains. The
 * paths match the web app's apple-app-site-association route and
 * src/shared/links.ts. Android filters have no exclusions before Android 15,
 * so the ids are spelled out: ".*" would also take /calendar/new and
 * /calendar/<id>/edit, which stay on the web. The fixture build has the filter
 * too, for the emulator check.
 */
export function androidLinkFilters(env: Record<string, string | undefined>) {
  const host = httpsHost(env);
  if (!host) return undefined;
  const paths = [
    { pathPrefix: "/join/" },
    { path: "/setup-account" },
    { pathPattern: `/g/${ID}/calendar/${ID}` },
    { pathPattern: `/g/${ID}/announcements` },
    { pathPattern: `/g/${ID}/serving/${ID}` },
    { path: "/serving/go" },
  ];
  return [
    {
      action: "VIEW",
      autoVerify: true,
      category: ["BROWSABLE", "DEFAULT"],
      data: paths.map((path) => ({ scheme: "https", host, ...path })),
    },
  ];
}

/**
 * The notification service extension that shows a pushed message's sender and text. Off until its App Group
 * (group.app.two42.mobile) and its identifier (app.two42.mobile.NotificationService) are registered with Apple
 * and EAS, as the README's "Adding an iPhone capability" says: a build that asks for them sooner fails to sign.
 * Without it a message's push reads "New message".
 */
const MESSAGE_EXTENSION = process.env.TWO42_MESSAGE_EXTENSION === "1";

const collected = (type: string) => ({
  NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
});

/**
 * The app's privacy manifest. The API reasons are the union of what the app's libraries declare in their own
 * manifests, so an upload is not refused when a precompiled library's manifest is left out of the app's.
 * The data types match the App Store privacy labels and components/legal/privacy.ts.
 */
export const PRIVACY_MANIFEST = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [] as string[],
  NSPrivacyAccessedAPITypes: [
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults", NSPrivacyAccessedAPITypeReasons: ["CA92.1"] },
    {
      NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryFileTimestamp",
      NSPrivacyAccessedAPITypeReasons: ["C617.1", "0A2A.1", "3B52.1"],
    },
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategorySystemBootTime", NSPrivacyAccessedAPITypeReasons: ["35F9.1"] },
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryDiskSpace", NSPrivacyAccessedAPITypeReasons: ["E174.1", "85F4.1"] },
  ],
  NSPrivacyCollectedDataTypes: [
    collected("Name"),
    collected("EmailAddress"),
    collected("PhoneNumber"),
    collected("PhysicalAddress"),
    collected("PhotosorVideos"),
    collected("OtherUserContent"),
    collected("UserID"),
    // Church membership is religious affiliation, which Apple counts as sensitive info.
    collected("SensitiveInfo"),
  ],
};

// The demo build is CI-only: refuse it in any EAS build, so a store binary can
// never ship the fixture backend.
assertDemoModeAllowed(process.env);
assertToolbarDrawAllowed(process.env);
assertMeasureAllowed(process.env);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: IS_DEV_VARIANT ? "two42 Dev" : "two42",
  slug: "two42",
  scheme: IS_DEV_VARIANT ? "two42-dev" : "two42",
  version: "0.43.1", // x-release-please-version
  orientation: "default",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: BUNDLE_ID,
    associatedDomains: associatedDomains(process.env),
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
    privacyManifests: PRIVACY_MANIFEST,
    infoPlist: {
      // Give asks whether Venmo is on the phone before opening it; iOS answers only for schemes listed here.
      LSApplicationQueriesSchemes: ["venmo"],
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
    package: BUNDLE_ID,
    intentFilters: androidLinkFilters(process.env),
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      monochromeImage: "./assets/adaptive-icon.png",
      backgroundColor: CLAY,
    },
    // The native modules declare more than the app uses. Contacts and photos go through the
    // system's own form and picker, which need no access, no reminder is scheduled on the phone,
    // nothing is drawn over other apps, and the saved sign-in is not behind a fingerprint.
    blockedPermissions: [
      "android.permission.CAMERA",
      "android.permission.RECORD_AUDIO",
      "android.permission.READ_CONTACTS",
      "android.permission.WRITE_CONTACTS",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
      "android.permission.RECEIVE_BOOT_COMPLETED",
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.USE_BIOMETRIC",
      "android.permission.USE_FINGERPRINT",
    ],
  },
  plugins: [
    "expo-router",
    "expo-localization",
    ["expo-secure-store", { faceIDPermission: "two42 uses Face ID to open your messages when you sign back in." }],
    [
      "expo-splash-screen",
      {
        backgroundColor: PAPER.light,
        image: "./assets/splash-icon.png",
        imageWidth: 120,
        dark: { backgroundColor: PAPER.dark, image: "./assets/splash-icon.png" },
      },
    ],
    [
      "expo-notifications",
      {
        color: CLAY,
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
    "./plugins/withLinksOpenedOnce",
    ...(MESSAGE_EXTENSION ? ["./plugins/withMessageNotifications"] : []),
    "./plugins/withVenmoQuery",
    ["expo-contacts", { contactsPermission: CONTACTS_PERMISSION }],
    [
      "expo-image-picker",
      {
        photosPermission: PHOTOS_PERMISSION,
        cameraPermission: "two42 uses the camera for photos you send in Messages.",
        microphonePermission: false,
      },
    ],
    [
      "expo-media-library",
      {
        // Save to Photos asks for add-only access; the same reading text as the picker, so neither replaces the other.
        photosPermission: PHOTOS_PERMISSION,
        savePhotosPermission: "two42 saves the Messages photos you choose to your library.",
        granularPermissions: [],
      },
    ],
  ],
  // The Expo project (@two42/two42). Not a secret: push tokens and every `eas` command need it,
  // and `eas` evaluates this file before it can read any environment.
  extra: { eas: { projectId: EAS_PROJECT_ID } },
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
});
