import { Directory, Paths } from "expo-file-system";

import { logError } from "@/log";

/** One place for every shared file, so those left behind can be found. */
const kept = () => new Directory(Paths.cache, "shared-files");
/** Folders whose share sheet has not closed yet. */
const open = new Set<string>();

function remove(stays: (name: string) => boolean): void {
  try {
    const all = kept();
    if (!all.exists) return;
    for (const folder of all.list()) if (!stays(folder.name)) folder.delete();
  } catch (error) {
    logError("Shared files could not be removed", error, { route: "/", step: "shared_files" });
  }
}

/** The iPhone's sharedFolder; also removes the files earlier shares left. */
export function sharedFolder(name: string): Directory {
  remove((left) => open.has(left));
  open.add(name);
  return new Directory(kept(), name);
}

/**
 * Keeps a file that was offered: Android's share sheet can close before the app
 * it went to has read it. The next share, the next start of the app or signing
 * out removes it.
 */
export function closeSharedFolder(folder: Directory, offered: boolean): void {
  open.delete(folder.name);
  if (!offered && folder.exists) folder.delete();
}

/** Removes every file kept for another app. */
export function forgetSharedFiles(): void {
  remove(() => false);
}
