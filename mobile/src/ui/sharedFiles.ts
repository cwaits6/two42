import { Directory, Paths } from "expo-file-system";

/** The folder for one file handed to the share sheet; the caller creates it. */
export function sharedFolder(name: string): Directory {
  return new Directory(Paths.cache, name);
}

/** Removes the folder: the iPhone's share sheet closes only once the other app has its copy. */
export function closeSharedFolder(folder: Directory, _offered: boolean): void {
  if (folder.exists) folder.delete();
}

/** Removes every file kept for another app; the iPhone keeps none. */
export function forgetSharedFiles(): void {}
