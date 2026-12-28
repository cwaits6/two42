import { File } from "expo-file-system";

import { logError } from "@/log";
import { closeSharedFolder, sharedFolder } from "@/ui/sharedFiles";
import { shareFile } from "@/ui/shareFile";

export const DATA_FILE_NAME = "my-two42-data.json";

const ROUTE = "/settings";

let exports = 0;

/**
 * Hands the member's data to the share sheet as a file. The iPhone removes the file once the sheet
 * closes, whether it was shared, cancelled or never opened; Android keeps one it offered for the app
 * that reads it, as sharedFiles.android.ts says. False when it couldn't be offered.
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
  const folder = sharedFolder(`data-export-${Date.now()}-${exports}`);
  let offered = false;
  try {
    folder.create({ intermediates: true });
    const file = new File(folder, fileName);
    file.create();
    await file.write(json);
    if (!stillOwner()) return true;
    await shareFile(file.uri);
    offered = true;
    return true;
  } catch (error) {
    logError("Data file could not be shared", error, { route: ROUTE, step: "share_data" });
    return false;
  } finally {
    try {
      closeSharedFolder(folder, offered);
    } catch (error) {
      logError("Data file could not be removed", error, { route: ROUTE, step: "share_data" });
    }
  }
}
