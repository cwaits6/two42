const BUILD_VARS = ["EXPO_PUBLIC_DEMO_MODE", "EXPO_PUBLIC_NO_TOOLBAR_DRAW", "EXPO_PUBLIC_MEASURE", "EAS_BUILD", "EAS_BUILD_PROFILE", "EXPO_PUBLIC_APP_VARIANT", "EXPO_PUBLIC_API_URL"] as const;

type Built = { name?: string; scheme?: string; ios?: { bundleIdentifier?: string }; android?: { package?: string } };

/**
 * Loads app.config.ts the way the Expo CLI does, with only the given build variables set,
 * and returns the built config with the redirect the app would send in emails.
 */
function loadConfig(env: Partial<Record<(typeof BUILD_VARS)[number], string>>) {
  const saved = BUILD_VARS.map((name) => [name, process.env[name]] as const);
  for (const name of BUILD_VARS) delete process.env[name];
  Object.assign(process.env, env);
  let built: Built = {};
  let redirect = "";
  try {
    jest.isolateModules(() => {
      built = jest.requireActual("./app.config").default({ config: {} });
      redirect = jest.requireActual("./src/config").RESET_REDIRECT;
    });
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  return { built, redirect };
}

describe("associatedDomains", () => {
  const { associatedDomains } = jest.requireActual("./app.config") as typeof import("./app.config");

  it("names the host of the web app the build talks to", () => {
    expect(associatedDomains({ EXPO_PUBLIC_API_URL: "https://app.two42.io" })).toEqual([
      "applinks:app.two42.io",
      "webcredentials:app.two42.io",
    ]);
    expect(associatedDomains({ EXPO_PUBLIC_API_URL: "https://app.two42.io:443/some/path/" })).toEqual([
      "applinks:app.two42.io",
      "webcredentials:app.two42.io",
    ]);
  });

  it.each([
    ["no web address", {}],
    ["an empty one", { EXPO_PUBLIC_API_URL: "" }],
    ["a local stack", { EXPO_PUBLIC_API_URL: "http://localhost:3100" }],
    ["a plain http host", { EXPO_PUBLIC_API_URL: "http://app.two42.io" }],
    ["something that isn't an address", { EXPO_PUBLIC_API_URL: "app.two42.io" }],
    ["the fixture build", { EXPO_PUBLIC_API_URL: "https://two42.io", EXPO_PUBLIC_DEMO_MODE: "1" }],
  ])("names none for %s", (_name, env) => {
    expect(associatedDomains(env)).toBeUndefined();
  });
});

describe("androidLinkFilters", () => {
  const { androidLinkFilters } = jest.requireActual("./app.config") as typeof import("./app.config");
  const { ANDROID_LINK_PATHS, linkTarget } = jest.requireActual<typeof import("./src/shared/links")>("./src/shared/links");
  const WEB = "https://app.two42.io";
  const G = "c0000000-0000-4000-8000-00000000000a";
  const E = "e0000000-0000-4000-8000-000000000001";

  type Data = { scheme: string; host: string; path?: string; pathPrefix?: string; pathPattern?: string };
  /** Android's own matching, for the rules the filter uses: "." is any one character and a pattern is the whole path. */
  const matches = ({ path, pathPrefix, pathPattern }: Data, tried: string) =>
    path !== undefined
      ? tried === path
      : pathPrefix !== undefined
        ? tried.startsWith(pathPrefix)
        : !!pathPattern && pathPattern.length === tried.length && [...pathPattern].every((c, i) => c === "." || c === tried[i]);
  const claimed = (path: string) =>
    androidLinkFilters({ EXPO_PUBLIC_API_URL: WEB })?.[0].data.some((data) => matches(data, path)) ?? false;

  it("is one verified filter for the host of the web app the build talks to", () => {
    const filters = androidLinkFilters({ EXPO_PUBLIC_API_URL: `${WEB}:443/some/path/` });
    expect(filters).toHaveLength(1);
    expect(filters?.[0]).toMatchObject({ action: "VIEW", autoVerify: true, category: ["BROWSABLE", "DEFAULT"] });
    for (const data of filters?.[0].data ?? []) expect(data).toMatchObject({ scheme: "https", host: "app.two42.io" });
  });

  it("claims the paths the app guards against handing back to itself", () => {
    const data = androidLinkFilters({ EXPO_PUBLIC_API_URL: WEB })?.[0].data ?? [];
    expect(data.map(({ scheme: _scheme, host: _host, ...path }) => path)).toEqual(ANDROID_LINK_PATHS);
  });

  it.each([
    [`/join/${E}`],
    [`/join/family/${E}`],
    ["/setup-account"],
    [`/g/${G}/calendar/${E}`],
    [`/g/${G}/announcements`],
    [`/g/${G}/serving/${E}`],
    ["/serving/go"],
  ])("claims %s, which the app has a screen for", (path) => {
    expect(claimed(path)).toBe(true);
    expect(linkTarget(`${WEB}${path}`, WEB, []).kind).toBe("app");
  });

  it.each([
    ["/"],
    ["/join"],
    [`/link-account/${E}`],
    [`/g/${G}/calendar`],
    [`/g/${G}/calendar/new`],
    [`/g/${G}/calendar/${E}/edit`],
    [`/g/not-a-group/calendar/${E}`],
    [`/g/${G}/announcements/new`],
    [`/g/${G}/prayer`],
    [`/g/${G}/serving/${E}/extra`],
  ])("leaves %s in the browser", (path) => {
    expect(claimed(path)).toBe(false);
    expect(linkTarget(`${WEB}${path}`, WEB, []).kind).toBe("web");
  });

  it.each([
    ["no web address", {}],
    ["an empty one", { EXPO_PUBLIC_API_URL: "" }],
    ["a plain http host", { EXPO_PUBLIC_API_URL: "http://localhost:3100" }],
    ["something that isn't an address", { EXPO_PUBLIC_API_URL: "app.two42.io" }],
  ])("claims nothing for %s", (_name, env) => {
    expect(androidLinkFilters(env)).toBeUndefined();
  });

  it("is in every build with a web address, the fixture build included", () => {
    const filters = androidLinkFilters({ EXPO_PUBLIC_API_URL: WEB });
    for (const env of [{}, { EXPO_PUBLIC_DEMO_MODE: "1" }, { EXPO_PUBLIC_APP_VARIANT: "development" }]) {
      const { built } = loadConfig({ EXPO_PUBLIC_API_URL: WEB, ...env }) as { built: { android?: { intentFilters?: unknown } } };
      expect(built.android?.intentFilters).toEqual(filters);
    }
  });
});

describe("the demo build switch", () => {
  it("stops the config from loading in any EAS build, local or cloud", () => {
    expect(() => loadConfig({ EXPO_PUBLIC_DEMO_MODE: "1", EAS_BUILD: "true" })).toThrow(/CI simulator builds only/);
    expect(() => loadConfig({ EXPO_PUBLIC_DEMO_MODE: "1", EAS_BUILD_PROFILE: "production" })).toThrow(
      /CI simulator builds only/,
    );
  });

  it("is allowed for a plain prebuild, and nothing is refused without it", () => {
    expect(() => loadConfig({ EXPO_PUBLIC_DEMO_MODE: "1" })).not.toThrow();
    expect(() => loadConfig({ EAS_BUILD: "true", EAS_BUILD_PROFILE: "production" })).not.toThrow();
  });
});

describe("the switch that turns toolbar icon drawing off", () => {
  it("stops the config from loading in any EAS build, local or cloud", () => {
    expect(() => loadConfig({ EXPO_PUBLIC_NO_TOOLBAR_DRAW: "1", EAS_BUILD: "true" })).toThrow(/tests and local builds only/);
    expect(() => loadConfig({ EXPO_PUBLIC_NO_TOOLBAR_DRAW: "1", EAS_BUILD_PROFILE: "production" })).toThrow(
      /tests and local builds only/,
    );
  });

  it("is allowed for a plain prebuild", () => {
    expect(() => loadConfig({ EXPO_PUBLIC_NO_TOOLBAR_DRAW: "1" })).not.toThrow();
  });
});

describe("the switch that measures pages", () => {
  it("stops the config from loading in any EAS build, and is allowed for a plain prebuild", () => {
    expect(() => loadConfig({ EXPO_PUBLIC_MEASURE: "1", EAS_BUILD: "true" })).toThrow(/local builds only/);
    expect(() => loadConfig({ EXPO_PUBLIC_MEASURE: "1", EAS_BUILD_PROFILE: "production" })).toThrow(/local builds only/);
    expect(() => loadConfig({ EXPO_PUBLIC_MEASURE: "1" })).not.toThrow();
  });
});

describe("the development variant", () => {
  it("is a separate app, so a build from a Mac never replaces the TestFlight one", () => {
    const { built, redirect } = loadConfig({ EXPO_PUBLIC_APP_VARIANT: "development" });
    expect(built.name).toBe("two42 Dev");
    expect(built.ios?.bundleIdentifier).toBe("app.two42.mobile.dev");
    expect(built.android?.package).toBe("app.two42.mobile.dev");
    expect(redirect).toBe(`${built.scheme}://auth/callback`);
    expect(built.scheme).toBe("two42-dev");
  });

  it("leaves the release app's fixed values alone", () => {
    const { built, redirect } = loadConfig({ EAS_BUILD: "true", EAS_BUILD_PROFILE: "production" });
    expect(built.name).toBe("two42");
    expect(built.ios?.bundleIdentifier).toBe("app.two42.mobile");
    expect(built.android?.package).toBe("app.two42.mobile");
    expect(redirect).toBe("two42://auth/callback");
  });
});

describe("the Expo project", () => {
  it("is named in the config, so push tokens and `eas` work without any environment", () => {
    let config: { extra?: { eas?: { projectId?: string } } } = {};
    const saved = BUILD_VARS.map((name) => [name, process.env[name]] as const);
    for (const name of BUILD_VARS) delete process.env[name];
    try {
      jest.isolateModules(() => {
        const { default: build, EAS_PROJECT_ID } = jest.requireActual("./app.config");
        config = build({ config: {} });
        expect(config.extra?.eas?.projectId).toBe(EAS_PROJECT_ID);
      });
    } finally {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
    expect(config.extra?.eas?.projectId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("light and dark", () => {
  it("follows the phone's setting, with each launch screen on the palette's page ground", () => {
    const { built } = loadConfig({}) as { built: { userInterfaceStyle?: string; plugins?: unknown[] } };
    expect(built.userInterfaceStyle).toBe("automatic");
    const splash = built.plugins?.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen") as
      | [string, { backgroundColor: string; dark: { backgroundColor: string } }]
      | undefined;
    const { palette } = jest.requireActual<typeof import("./src/theme/palette")>("./src/theme/palette");
    expect(splash?.[1].backgroundColor).toBe(palette.light.paper);
    expect(splash?.[1].dark.backgroundColor).toBe(palette.dark.paper);
    const notifications = built.plugins?.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-notifications") as
      | [string, { color: string }]
      | undefined;
    expect(notifications?.[1].color).toBe(palette.light.clay);
  });
});

describe("the Contacts permission", () => {
  it("says why the app asks, in the words the system prompt shows", () => {
    const { built } = loadConfig({});
    const plugins = (built as { plugins?: unknown[] }).plugins ?? [];
    expect(plugins).toContainEqual(["expo-contacts", { contactsPermission: "two42 adds people you choose to your contacts. When you save someone, two42 adds a short note to that new contact saying it was added from two42, on what date, and which group and church the person is in. two42 never reads your existing contacts or their notes." }]);
  });
});

describe("the Face ID permission", () => {
  it("says why the app asks, in the words the system prompt shows", () => {
    const { built } = loadConfig({});
    const plugins = (built as { plugins?: unknown[] }).plugins ?? [];
    expect(plugins).toContainEqual(["expo-secure-store", { faceIDPermission: "two42 uses Face ID to open your messages when you sign back in." }]);
  });
});

describe("payment apps", () => {
  it("lists Venmo's link scheme, so the app can ask whether Venmo is on the phone", () => {
    const { built } = loadConfig({}) as { built: { ios?: { infoPlist?: { LSApplicationQueriesSchemes?: string[] } } } };
    expect(built.ios?.infoPlist?.LSApplicationQueriesSchemes).toEqual(["venmo"]);
    expect((built as { plugins?: unknown[] }).plugins).toContain("./plugins/withVenmoQuery");
  });
});

describe("the app version", () => {
  it("is the release's version, which the release PR writes into app.config.ts", () => {
    const { built } = loadConfig({}) as { built: { version?: string } };
    const fs = jest.requireActual<typeof import("node:fs")>("node:fs");
    const path = jest.requireActual<typeof import("node:path")>("node:path");
    const release = JSON.parse(fs.readFileSync(path.join(__dirname, "../.release-please-manifest.json"), "utf8"))["."];
    expect(built.version).toBe(release);
  });
});

describe("the Android app", () => {
  type Android = {
    adaptiveIcon?: { foregroundImage?: string; monochromeImage?: string; backgroundColor?: string };
    permissions?: string[];
    blockedPermissions?: string[];
    googleServicesFile?: string;
    versionCode?: number;
    predictiveBackGestureEnabled?: boolean;
  };
  const android = () => (loadConfig({}).built as { android?: Android }).android ?? {};
  const fs = jest.requireActual<typeof import("node:fs")>("node:fs");
  const path = jest.requireActual<typeof import("node:path")>("node:path");

  it("draws its icon from artwork in the repo, on Clay", () => {
    const { adaptiveIcon } = android();
    const { palette } = jest.requireActual<typeof import("./src/theme/palette")>("./src/theme/palette");
    expect(adaptiveIcon?.backgroundColor).toBe(palette.light.clay);
    for (const image of [adaptiveIcon?.foregroundImage, adaptiveIcon?.monochromeImage]) {
      expect(image).toBeTruthy();
      expect(fs.statSync(path.join(__dirname, image ?? "missing"), { throwIfNoEntry: false })?.isFile()).toBe(true);
    }
  });

  it("leaves the system's Back to the app's own handler", () => {
    // With the predictive Back opt-in, Back on the emulator never reached the app's handler and left
    // the app from any screen. Turn it on only once a build shows Back closing the drawer with it.
    expect(android().predictiveBackGestureEnabled).toBeUndefined();
  });

  it("asks for nothing the app doesn't use", () => {
    const { permissions, blockedPermissions } = android();
    expect(permissions).toBeUndefined();
    expect(blockedPermissions).toEqual(
      expect.arrayContaining([
        "android.permission.CAMERA",
        "android.permission.RECORD_AUDIO",
        "android.permission.READ_CONTACTS",
        "android.permission.WRITE_CONTACTS",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
      ]),
    );
    // Add to calendar asks for these.
    expect(blockedPermissions).not.toContain("android.permission.READ_CALENDAR");
    expect(blockedPermissions).not.toContain("android.permission.WRITE_CALENDAR");
    expect(blockedPermissions).not.toContain("android.permission.POST_NOTIFICATIONS");
  });

  it("carries no push service file and leaves its build number to EAS", () => {
    expect(android().googleServicesFile).toBeUndefined();
    expect(android().versionCode).toBeUndefined();
    const eas = JSON.parse(fs.readFileSync(path.join(__dirname, "eas.json"), "utf8"));
    expect(eas.cli.appVersionSource).toBe("remote");
    expect(eas.build.production.autoIncrement).toBe(true);
  });

  it("builds an installable file for testing and a bundle for the store", () => {
    const { build } = JSON.parse(fs.readFileSync(path.join(__dirname, "eas.json"), "utf8"));
    expect(build.development.android.buildType).toBe("apk");
    expect(build.preview.android.buildType).toBe("apk");
    expect(build.production.android.buildType).toBe("app-bundle");
  });
});

describe("the privacy manifest", () => {
  type Manifest = {
    NSPrivacyTracking?: boolean;
    NSPrivacyTrackingDomains?: string[];
    NSPrivacyAccessedAPITypes?: { NSPrivacyAccessedAPIType: string; NSPrivacyAccessedAPITypeReasons: string[] }[];
    NSPrivacyCollectedDataTypes?: {
      NSPrivacyCollectedDataType: string;
      NSPrivacyCollectedDataTypeLinked: boolean;
      NSPrivacyCollectedDataTypeTracking: boolean;
      NSPrivacyCollectedDataTypePurposes: string[];
    }[];
  };
  const manifest = () =>
    (loadConfig({}).built as { ios?: { privacyManifests?: Manifest } }).ios?.privacyManifests ?? {};

  it("turns tracking off and lists no tracking domains", () => {
    expect(manifest().NSPrivacyTracking).toBe(false);
    expect(manifest().NSPrivacyTrackingDomains).toEqual([]);
  });

  // The reasons the app's libraries declare in their own manifests; a library update that adds one belongs here too.
  it.each([
    ["UserDefaults", ["CA92.1"]],
    ["FileTimestamp", ["C617.1", "0A2A.1", "3B52.1"]],
    ["SystemBootTime", ["35F9.1"]],
    ["DiskSpace", ["E174.1", "85F4.1"]],
  ])("gives the reasons the app reads %s", (category, reasons) => {
    const entry = manifest().NSPrivacyAccessedAPITypes?.find(
      (type) => type.NSPrivacyAccessedAPIType === `NSPrivacyAccessedAPICategory${category}`,
    );
    expect(entry?.NSPrivacyAccessedAPITypeReasons).toEqual(reasons);
  });

  it("lists only the API categories it gives reasons for", () => {
    expect(manifest().NSPrivacyAccessedAPITypes?.map((type) => type.NSPrivacyAccessedAPIType)).toHaveLength(4);
  });

  it("lists the data two42 collects, linked to the person, for the app's own use and never for tracking", () => {
    const types = manifest().NSPrivacyCollectedDataTypes ?? [];
    expect(types.map((type) => type.NSPrivacyCollectedDataType)).toEqual(
      [
        "Name",
        "EmailAddress",
        "PhoneNumber",
        "PhysicalAddress",
        "PhotosorVideos",
        "OtherUserContent",
        "UserID",
        "SensitiveInfo",
      ].map((type) => `NSPrivacyCollectedDataType${type}`),
    );
    for (const type of types) {
      expect(type.NSPrivacyCollectedDataTypeLinked).toBe(true);
      expect(type.NSPrivacyCollectedDataTypeTracking).toBe(false);
      expect(type.NSPrivacyCollectedDataTypePurposes).toEqual(["NSPrivacyCollectedDataTypePurposeAppFunctionality"]);
    }
  });
});
