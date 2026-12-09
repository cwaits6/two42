import { Directory, File, Paths } from "expo-file-system";
import { Share } from "react-native";

import { logError } from "@/log";

let exports = 0;

/**
 * Hands text to the share sheet as a file, and removes the file once the sheet closes, whether it
 * was shared, cancelled or never opened. False when it couldn't be offered. The file holds a
 * person's data, so neither its contents nor its path is logged. Each export gets its own folder,
 * so one export can't overwrite or remove the file another is sharing.
 */
export async function shareTempFile(
  file: { folder: string; name: string; contents: string },
  where: { route: string; step: string; what: string },
): Promise<boolean> {
  exports += 1;
  const folder = new Directory(Paths.cache, `${file.folder}-${Date.now()}-${exports}`);
  try {
    folder.create();
    const shared = new File(folder, file.name);
    shared.create();
    await shared.write(file.contents);
    await Share.share({ url: shared.uri });
    return true;
  } catch (error) {
    logError(`${where.what} could not be shared`, error, { route: where.route, step: where.step });
    return false;
  } finally {
    try {
      if (folder.exists) folder.delete();
    } catch (error) {
      logError(`${where.what} could not be removed`, error, { route: where.route, step: where.step });
    }
  }
}
