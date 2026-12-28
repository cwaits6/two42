import type { ContactList } from "@/shared/contactList";
import { contactListHtml } from "@/shared/contactListHtml";
import { contactListPages } from "@/shared/contactListPages";
import { contactListPhotos } from "@/shared/contactListPhotos";

import { sharePdf, withPrintPhotos, type Printed } from "./printPdf";

export const CONTACT_LIST_FILE = "Contact list.pdf";
const PRINTED: Printed = { file: CONTACT_LIST_FILE, folder: "contact-list", step: "contact_list", what: "Contact list" };
// Photos print small, so a list of hundreds stays a PDF the share sheet can send.
const PHOTO_WIDTH = 160;

/** The list as one HTML document, with each photo that loaded made small and embedded. */
export async function contactListDocument(list: ContactList, withPhotos: boolean): Promise<string> {
  const photos = withPhotos ? await withPrintPhotos(PRINTED, PHOTO_WIDTH, (shrink) => contactListPhotos(list, shrink)) : {};
  const pages = contactListPages(list, { withPhotos, photos });
  return contactListHtml(list, pages, { withPhotos, photos }).document;
}

/** Makes the list a PDF named "Contact list.pdf" and shares it, as sharePdf() does. */
export function printContactList(list: ContactList, withPhotos: boolean, onMade?: () => void): Promise<boolean> {
  return sharePdf(PRINTED, () => contactListDocument(list, withPhotos), onMade);
}
