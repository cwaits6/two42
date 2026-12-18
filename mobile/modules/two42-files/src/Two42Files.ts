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
 * The messages folder: Application Support/messages on an iPhone and
 * no_backup/messages in the app's files on Android, left out of backups and
 * readable after the phone's first unlock. Every path is relative to it. Null
 * where the module isn't built in.
 */
export const messagesFolder: NativeFiles | null = requireOptionalNativeModule<NativeFiles>("Two42Files");
