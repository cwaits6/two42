import { Directory, File, Paths } from "expo-file-system";
import { Share } from "react-native";

import { logError } from "@/log";

export const DATA_FILE_NAME = "my-two42-data.json";

const ROUTE = "/settings";

let exports = 0;

/**
 * Hands the member's data to the share sheet as a file, and removes the file once the sheet
 * closes, whether it was shared, cancelled or never opened. False when it couldn't be offered.
 * The file holds the member's own data, so neither its contents nor its path is logged.
 * Each export gets its own folder, so one export can't overwrite or remove the file another is sharing.
 * `stillOwner` is asked again after the write: a member signed out meanwhile never has the file offered
 * to whoever holds the phone next. That case returns true, since there is nothing to tell anyone.
 */
export async function shareDataFile(
  json: string,
  fileName: string = DATA_FILE_NAME,
  stillOwner: () => boolean = () => true,
): Promise<boolean> {
  exports += 1;
  const folder = new Directory(Paths.cache, `data-export-${Date.now()}-${exports}`);
  try {
    folder.create();
    const file = new File(folder, fileName);
    file.create();
    await file.write(json);
    if (!stillOwner()) return true;
    await Share.share({ url: file.uri });
    return true;
  } catch (error) {
    logError("Data file could not be shared", error, { route: ROUTE, step: "share_data" });
    return false;
  } finally {
    try {
      if (folder.exists) folder.delete();
    } catch (error) {
      logError("Data file could not be removed", error, { route: ROUTE, step: "share_data" });
    }
  }
}
