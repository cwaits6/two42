import { getDocumentAsync } from "expo-document-picker";
import { File } from "expo-file-system";

import { logError } from "@/log";
import { isPdf } from "@/shared/pdfContent";
import { PDF_MAX_BYTES } from "@/shared/teamPage";

const ROUTE = "/g/[groupId]/group/serving/team-item";

export type PickedPdf =
  | { kind: "picked"; name: string; pdf: ArrayBuffer }
  | { kind: "tooLarge" }
  | { kind: "notPdf" }
  | { kind: "cancelled" }
  | { kind: "failed" };

/** A PDF chosen from Files, read and then removed from the app's cache, whatever happens. Its name is never logged. */
export async function pickPdf(): Promise<PickedPdf> {
  let uri: string | null = null;
  try {
    const result = await getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true, multiple: false });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return { kind: "cancelled" };
    uri = asset.uri;
    const file = new File(asset.uri);
    // Before it is read: a file far over the limit would not fit in memory.
    if (file.size > PDF_MAX_BYTES) return { kind: "tooLarge" };
    const pdf = await file.arrayBuffer();
    return isPdf(new Uint8Array(pdf)) ? { kind: "picked", name: asset.name, pdf } : { kind: "notPdf" };
  } catch (error) {
    logError("PDF could not be read", error, { route: ROUTE, step: "pick_pdf" });
    return { kind: "failed" };
  } finally {
    if (uri) {
      try {
        const copy = new File(uri);
        if (copy.exists) copy.delete();
      } catch (error) {
        logError("PDF could not be removed", error, { route: ROUTE, step: "pick_pdf" });
      }
    }
  }
}
