import { File } from "expo-file-system";

import { logError } from "@/log";

import { closeSharedFolder, sharedFolder } from "./sharedFiles";
import { shareFile } from "./shareFile";

let exports = 0;

/** Text to write, or a file something else already made, such as a PDF. */
type Shared = { folder: string; name: string } & ({ contents: string } | { from: string });

/**
 * Hands text, or a file that already exists, to the share sheet as a file. The iPhone removes it once
 * the sheet closes, whether it was shared, cancelled or never opened; Android keeps one it offered for
 * the app that reads it, as sharedFiles.android.ts says. False when it couldn't be offered. The file
 * holds a person's data, so neither its contents nor its path is logged. Each export gets its own
 * folder, so one export can't overwrite or remove the file another is sharing.
 * A file given as `from` is moved into that folder, and is gone afterwards wherever it ended up.
 */
export async function shareTempFile(
  file: Shared,
  where: { route: string; step: string; what: string },
): Promise<boolean> {
  exports += 1;
  const folder = sharedFolder(`${file.folder}-${Date.now()}-${exports}`);
  let offered = false;
  try {
    folder.create({ intermediates: true });
    const shared = new File(folder, file.name);
    if ("from" in file) {
      await new File(file.from).move(shared);
    } else {
      shared.create();
      await shared.write(file.contents);
    }
    await shareFile(shared.uri);
    offered = true;
    return true;
  } catch (error) {
    logError(`${where.what} could not be shared`, error, { route: where.route, step: where.step });
    return false;
  } finally {
    try {
      closeSharedFolder(folder, offered);
      if ("from" in file) {
        // Still there only when the move failed.
        const original = new File(file.from);
        if (original.exists) original.delete();
      }
    } catch (error) {
      logError(`${where.what} could not be removed`, error, { route: where.route, step: where.step });
    }
  }
}
