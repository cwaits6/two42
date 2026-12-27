import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as Print from "expo-print";

import { logError } from "@/log";
import type { ContactList } from "@/shared/contactList";
import { contactListHtml } from "@/shared/contactListHtml";
import { contactListPages, LAYOUT } from "@/shared/contactListPages";
import { contactListPhotos } from "@/shared/contactListPhotos";
import { shareTempFile } from "@/ui/shareTempFile";

export const CONTACT_LIST_FILE = "Contact list.pdf";
const WHERE = { route: "/g/[groupId]/directory/print", step: "contact_list", what: "Contact list" };
// Photos print small, so a list of hundreds stays a PDF the share sheet can send.
const PHOTO_WIDTH = 160;

let lists = 0;

/** The list as one HTML document, with each photo that loaded made small and embedded. */
export async function contactListDocument(list: ContactList, withPhotos: boolean): Promise<string> {
  lists += 1;
  const folder = new Directory(Paths.cache, `contact-list-photos-${Date.now()}-${lists}`);
  let downloads = 0;
  try {
    const photos = withPhotos
      ? await contactListPhotos(list, async (link) => {
          let source = link;
          if (/^https?:/.test(link)) {
            if (!folder.exists) folder.create();
            downloads += 1;
            // Each under a name of its own: signed links often end in the same file name.
            source = (await File.downloadFileAsync(link, new File(folder, `${downloads}.jpg`))).uri;
          }
          const context = ImageManipulator.manipulate(source);
          context.resize({ width: PHOTO_WIDTH });
          const image = await context.renderAsync();
          const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
          // The manipulator also leaves the small photo as a file of its own, outside `folder`.
          try {
            new File(saved.uri).delete();
          } catch (error) {
            logError("Contact list photos could not be removed", error, { route: WHERE.route, step: "photos" });
          }
          return saved.base64 ? `data:image/jpeg;base64,${saved.base64}` : null;
        })
      : {};
    const pages = contactListPages(list, { withPhotos, photos });
    return contactListHtml(list, pages, { withPhotos, photos }).document;
  } finally {
    try {
      if (folder.exists) folder.delete();
    } catch (error) {
      logError("Contact list photos could not be removed", error, { route: WHERE.route, step: "photos" });
    }
  }
}

/**
 * Makes the list a PDF named "Contact list.pdf" and opens the share sheet, to print, AirDrop or
 * save it. The PDF is removed when the sheet closes. True when the sheet was offered, shared or
 * cancelled; false when the PDF could not be made, and then no sheet opens. `onMade` runs once the
 * PDF exists, just before the sheet.
 */
export async function printContactList(list: ContactList, withPhotos: boolean, onMade?: () => void): Promise<boolean> {
  let uri: string;
  try {
    const html = await contactListDocument(list, withPhotos);
    ({ uri } = await Print.printToFileAsync({
      html,
      width: LAYOUT.pageWidth,
      height: LAYOUT.pageHeight,
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
    }));
  } catch (error) {
    logError("Contact list could not be made", error, { route: WHERE.route, step: "pdf" });
    return false;
  }
  onMade?.();
  return shareTempFile({ folder: "contact-list", name: CONTACT_LIST_FILE, from: uri }, WHERE);
}
