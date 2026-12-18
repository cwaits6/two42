// Adds the Notification Service Extension that opens a pushed message on the
// phone (notification-service/NotificationService.swift), and the app group
// it shares with the app: the MLS store, the names a push shows, and a
// keychain item with the store's key. See docs/design/MESSAGES-ENCRYPTION.md.
const fs = require("fs");
const path = require("path");
const {
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins");

const TARGET = "NotificationService";
const SOURCE = path.dirname(require.resolve("./notification-service/NotificationService.swift"));
const FILES = ["NotificationService.swift", "Info.plist", `${TARGET}.entitlements`];
// The encryption library the app links through its pod, linked here directly.
const MLS = "$(SRCROOT)/../modules/two42-mls/ios/Frameworks/Two42MlsCore.xcframework";
const DEPLOYMENT_TARGET = "16.4";

function appGroupOf(bundleId) {
  return `group.${bundleId}`;
}

function plist(entries) {
  const body = Object.entries(entries)
    .map(([key, value]) => {
      if (Array.isArray(value)) return `  <key>${key}</key>\n  <array>${value.map((v) => `<string>${v}</string>`).join("")}</array>`;
      if (typeof value === "object") return `  <key>${key}</key>\n  <dict>\n${plist(value).replace(/^/gm, "  ")}\n  </dict>`;
      return `  <key>${key}</key>\n  <string>${value}</string>`;
    })
    .join("\n");
  return body;
}

function plistFile(entries) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${plist(entries)}
</dict>
</plist>
`;
}

/** The extension's bundle identifier, which EAS signs with a profile of its own. */
function extensionBundleId(config) {
  return `${config.ios.bundleIdentifier}.${TARGET}`;
}

// The xcode package stores a target's name quoted, so pbxTargetByName(TARGET) never finds it.
function hasTarget(project) {
  const targets = project.pbxNativeTargetSection();
  return Object.keys(targets).some((key) => key.endsWith("_comment") && targets[key].replace(/"/g, "") === TARGET);
}

function withMessageNotifications(config) {
  const bundleId = config.ios.bundleIdentifier;
  const group = appGroupOf(bundleId);

  config = withEntitlementsPlist(config, (c) => {
    c.modResults["com.apple.security.application-groups"] = [group];
    return c;
  });

  config = withInfoPlist(config, (c) => {
    c.modResults.Two42AppGroup = group;
    return c;
  });

  config = withDangerousMod(config, [
    "ios",
    async (c) => {
      // Every path here is Expo's own project root joined with constants; nothing comes from a person.
      // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
      const dir = path.join(c.modRequest.platformProjectRoot, TARGET);
      fs.mkdirSync(dir, { recursive: true });
      // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
      fs.copyFileSync(path.join(SOURCE, "NotificationService.swift"), path.join(dir, "NotificationService.swift"));
      fs.writeFileSync(
        // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
        path.join(dir, "Info.plist"),
        plistFile({
          CFBundleDevelopmentRegion: "$(DEVELOPMENT_LANGUAGE)",
          CFBundleDisplayName: TARGET,
          CFBundleExecutable: "$(EXECUTABLE_NAME)",
          CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
          CFBundleInfoDictionaryVersion: "6.0",
          CFBundleName: "$(PRODUCT_NAME)",
          CFBundlePackageType: "$(PRODUCT_BUNDLE_PACKAGE_TYPE)",
          // The app's own, which App Store Connect requires an extension to match.
          CFBundleShortVersionString: config.version,
          CFBundleVersion: config.ios.buildNumber ?? "1",
          Two42AppGroup: group,
          NSExtension: {
            NSExtensionPointIdentifier: "com.apple.usernotifications.service",
            NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).NotificationService",
          },
        }),
      );
      fs.writeFileSync(
        // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
        path.join(dir, `${TARGET}.entitlements`),
        plistFile({ "com.apple.security.application-groups": [group] }),
      );
      return c;
    },
  ]);

  config = withXcodeProject(config, (c) => {
    const project = c.modResults;

    // A prebuild without --clean keeps the target, but the development variant
    // changes the bundle ID, so the settings below are written every time.
    if (!hasTarget(project)) {
      const objects = project.hash.project.objects;
      objects.PBXTargetDependency = objects.PBXTargetDependency || {};
      objects.PBXContainerItemProxy = objects.PBXContainerItemProxy || {};

      const folder = project.addPbxGroup(FILES, TARGET, TARGET);
      const groups = objects.PBXGroup;
      for (const key of Object.keys(groups)) {
        const entry = groups[key];
        if (typeof entry === "object" && entry.name === undefined && entry.path === undefined) {
          project.addToPbxGroup(folder.uuid, key);
        }
      }

      const target = project.addTarget(TARGET, "app_extension", TARGET, extensionBundleId(c));
      project.addBuildPhase(["NotificationService.swift"], "PBXSourcesBuildPhase", "Sources", target.uuid);
      project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
      project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
    }

    const app = project.getFirstTarget().firstTarget;
    const configurations = project.pbxXCBuildConfigurationSection();
    let team = null;
    for (const id of Object.keys(configurations)) {
      const settings = configurations[id].buildSettings;
      if (settings && settings.PRODUCT_NAME === `"${app.name.replace(/"/g, "")}"` && settings.DEVELOPMENT_TEAM) {
        team = settings.DEVELOPMENT_TEAM;
      }
    }
    for (const id of Object.keys(configurations)) {
      const settings = configurations[id].buildSettings;
      if (!settings || settings.PRODUCT_NAME !== `"${TARGET}"`) continue;
      Object.assign(settings, {
        PRODUCT_BUNDLE_IDENTIFIER: `"${extensionBundleId(c)}"`,
        INFOPLIST_FILE: `${TARGET}/Info.plist`,
        CODE_SIGN_ENTITLEMENTS: `${TARGET}/${TARGET}.entitlements`,
        CODE_SIGN_STYLE: "Automatic",
        IPHONEOS_DEPLOYMENT_TARGET: DEPLOYMENT_TARGET,
        SWIFT_VERSION: "5.0",
        TARGETED_DEVICE_FAMILY: '"1,2"',
        GENERATE_INFOPLIST_FILE: "NO",
        '"SWIFT_INCLUDE_PATHS[sdk=iphoneos*]"': `"${MLS}/ios-arm64/Headers"`,
        '"SWIFT_INCLUDE_PATHS[sdk=iphonesimulator*]"': `"${MLS}/ios-arm64_x86_64-simulator/Headers"`,
        '"LIBRARY_SEARCH_PATHS[sdk=iphoneos*]"': `"${MLS}/ios-arm64"`,
        '"LIBRARY_SEARCH_PATHS[sdk=iphonesimulator*]"': `"${MLS}/ios-arm64_x86_64-simulator"`,
        OTHER_LDFLAGS: ['"-ltwo42_mls_core"', '"-framework"', "Security", '"-framework"', "CoreFoundation"],
        ...(team ? { DEVELOPMENT_TEAM: team } : {}),
      });
    }
    return c;
  });

  // EAS makes and signs with a provisioning profile for each extension it is told of.
  const eas = (config.extra && config.extra.eas) || {};
  const build = eas.build || {};
  const experimental = build.experimental || {};
  const ios = experimental.ios || {};
  const extensions = (ios.appExtensions || []).filter((e) => e.targetName !== TARGET);
  config.extra = {
    ...config.extra,
    eas: {
      ...eas,
      build: {
        ...build,
        experimental: {
          ...experimental,
          ios: {
            ...ios,
            appExtensions: [
              ...extensions,
              {
                targetName: TARGET,
                bundleIdentifier: extensionBundleId(config),
                entitlements: { "com.apple.security.application-groups": [group] },
              },
            ],
          },
        },
      },
    },
  };
  return config;
}

module.exports = withMessageNotifications;
module.exports.appGroupOf = appGroupOf;
