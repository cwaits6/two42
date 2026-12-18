import { requireOptionalNativeModule } from "expo";

type NativeFiles = {
  root(): string;
  prepare(folder: string): Promise<void>;
  read(file: string): Promise<string | null>;
  write(file: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  list(folder: string): Promise<string[]>;
  attributes(path: string): Promise<{ excludedFromBackup: boolean; protection: string }>;
  /** The app group shared with the notification service extension; null in a build without it. */
  appGroup(): string | null;
  /** The same folder inside that app group, or null. */
  sharedRoot(): string | null;
  /** Moves a file to the same place in the shared folder; true when it is there now. */
  moveToShared(file: string): Promise<boolean>;
  sharedExists(path: string): Promise<boolean>;
  sharedWrite(file: string, text: string): Promise<void>;
  sharedRemove(path: string): Promise<void>;
};

/**
 * The messages folder: Application Support/messages, left out of iCloud and
 * computer backups, readable after the phone's first unlock. Every path is
 * relative to it. Null where the module isn't built in, which today is
 * anything but an iPhone.
 */
export const messagesFolder: NativeFiles | null = requireOptionalNativeModule<NativeFiles>("Two42Files");
