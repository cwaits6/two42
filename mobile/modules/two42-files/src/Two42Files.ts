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
};

/**
 * The messages folder: Application Support/messages, left out of iCloud and
 * computer backups, readable after the phone's first unlock. Every path is
 * relative to it. Null where the module isn't built in, which today is
 * anything but an iPhone.
 */
export const messagesFolder: NativeFiles | null = requireOptionalNativeModule<NativeFiles>("Two42Files");
