import { getDocumentAsync } from "expo-document-picker";
import { File } from "expo-file-system";
import { Platform } from "react-native";

import { logError } from "@/log";

const ROUTE = "/profile/admin/import";

// Android gives a CSV whatever type the app that saved it chose, and greys out a file of any other
// type than these, so there the name is checked once the file is chosen.
const TYPES = Platform.OS === "android" ? "*/*" : ["text/csv", "text/comma-separated-values", "public.comma-separated-values-text"];

export type PickedCsv = { kind: "picked"; name: string; text: string } | { kind: "notCsv" } | { kind: "cancelled" } | { kind: "failed" };

/**
 * A CSV chosen from Files, read and then removed from the app's cache, whatever happens. The file
 * holds people's addresses, so neither its contents, its name nor its path is logged.
 */
export async function pickCsvFile(): Promise<PickedCsv> {
  let uri: string | null = null;
  try {
    const result = await getDocumentAsync({
      type: TYPES,
      copyToCacheDirectory: true,
      multiple: false,
    });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return { kind: "cancelled" };
    uri = asset.uri;
    if (!asset.name.toLowerCase().endsWith(".csv") && asset.mimeType !== "text/csv") return { kind: "notCsv" };
    return { kind: "picked", name: asset.name, text: await new File(asset.uri).text() };
  } catch (error) {
    logError("CSV file could not be read", error, { route: ROUTE, step: "pick_csv" });
    return { kind: "failed" };
  } finally {
    if (uri) {
      try {
        const copy = new File(uri);
        if (copy.exists) copy.delete();
      } catch (error) {
        logError("CSV file could not be removed", error, { route: ROUTE, step: "pick_csv" });
      }
    }
  }
}
