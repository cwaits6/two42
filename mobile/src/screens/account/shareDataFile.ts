import { File, Paths } from "expo-file-system";
import { Share } from "react-native";

import { logError } from "@/log";

export const DATA_FILE_NAME = "my-two42-data.json";

const ROUTE = "/settings";

/**
 * Hands the member's data to the share sheet as a file, and removes the file once the sheet
 * closes, whether it was shared, cancelled or never opened. False when it couldn't be offered.
 * The file holds the member's own data, so neither its contents nor its path is logged.
 */
export async function shareDataFile(json: string): Promise<boolean> {
  const file = new File(Paths.cache, DATA_FILE_NAME);
  try {
    file.create({ overwrite: true });
    await file.write(json);
    await Share.share({ url: file.uri });
    return true;
  } catch (error) {
    logError("Data file could not be shared", error, { route: ROUTE, step: "share_data" });
    return false;
  } finally {
    try {
      if (file.exists) file.delete();
    } catch (error) {
      logError("Data file could not be removed", error, { route: ROUTE, step: "share_data" });
    }
  }
}
