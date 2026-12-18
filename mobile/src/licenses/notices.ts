import { Platform } from "react-native";

/** One open source package the app is built from, as scripts/licenses/notices.js writes it. */
export type Notice = {
  kind: "npm" | "rust" | "font" | "ios" | "c";
  name: string;
  version: string;
  license: string;
  copyright: string;
  /** The index of its full notice in `Notices.texts`. */
  text: number;
  /** Set when only one platform's app includes it. */
  platform?: "ios" | "android";
};

export type Notices = {
  two42: { name: string; license: string; source: string; texts: number[] };
  packages: Notice[];
  texts: string[];
};

/**
 * The notices `npm run licenses` wrote at install. Not committed, so read
 * with require: the types do not depend on the file being there, and a
 * checkout that installed before the script existed fails here by name.
 */
export function loadNotices(): Notices {
  return require("./notices.generated.json") as Notices;
}

/** The entries this phone's app includes. */
export function noticesFor(notices: Notices, os: string = Platform.OS): Notice[] {
  return notices.packages.filter((entry) => !entry.platform || entry.platform === os);
}
