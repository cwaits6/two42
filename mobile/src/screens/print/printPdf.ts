import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as Print from "expo-print";

import { logError } from "@/log";
import { LAYOUT } from "@/shared/contactListPages";
import type { ShrinkPhoto } from "@/shared/contactListPhotos";
import { shareTempFile } from "@/ui/shareTempFile";

const ROUTE = "/g/[groupId]/directory/print";

/** What is printed: its file, the start of its temporary folders' names, and how the log names it. */
export interface Printed {
  file: string;
  folder: string;
  step: string;
  what: string;
}

let prints = 0;

/**
 * Runs `make` with a loader that makes each photo a JPEG data URI `width` pixels wide, and removes
 * every photo it downloaded afterwards.
 */
export async function withPrintPhotos<T>(printed: Printed, width: number, make: (shrink: ShrinkPhoto) => Promise<T>): Promise<T> {
  prints += 1;
  const folder = new Directory(Paths.cache, `${printed.folder}-photos-${Date.now()}-${prints}`);
  const notRemoved = (error: unknown) =>
    logError(`${printed.what} photos could not be removed`, error, { route: ROUTE, step: "photos" });
  let downloads = 0;
  try {
    return await make(async (link) => {
      let source = link;
      if (/^https?:/.test(link)) {
        if (!folder.exists) folder.create();
        downloads += 1;
        // Each under a name of its own: signed links often end in the same file name.
        source = (await File.downloadFileAsync(link, new File(folder, `${downloads}.jpg`))).uri;
      }
      const context = ImageManipulator.manipulate(source);
      context.resize({ width });
      const image = await context.renderAsync();
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
      // The manipulator also leaves the small photo as a file of its own, outside `folder`.
      try {
        new File(saved.uri).delete();
      } catch (error) {
        notRemoved(error);
      }
      return saved.base64 ? `data:image/jpeg;base64,${saved.base64}` : null;
    });
  } finally {
    try {
      if (folder.exists) folder.delete();
    } catch (error) {
      notRemoved(error);
    }
  }
}

/**
 * Makes the document a letter-size PDF and opens the share sheet, to print, AirDrop or save it.
 * The PDF is removed when the sheet closes. True when the sheet was offered, shared or cancelled;
 * false when the PDF could not be made, and then no sheet opens. `onMade` runs once the PDF exists,
 * just before the sheet.
 */
export async function sharePdf(printed: Printed, document: () => Promise<string>, onMade?: () => void): Promise<boolean> {
  let uri: string;
  try {
    const html = await document();
    ({ uri } = await Print.printToFileAsync({
      html,
      width: LAYOUT.pageWidth,
      height: LAYOUT.pageHeight,
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
    }));
  } catch (error) {
    logError(`${printed.what} could not be made`, error, { route: ROUTE, step: "pdf" });
    return false;
  }
  onMade?.();
  return shareTempFile({ folder: printed.folder, name: printed.file, from: uri }, { route: ROUTE, step: printed.step, what: printed.what });
}
