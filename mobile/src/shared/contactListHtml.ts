// Copied from lib/directory/print/contactListHtml.ts in the web app; keep the two in step.
// The contact list's pages as one HTML document: the web prints it in the browser and the phone
// app makes its PDF from it. Pure, and copied to mobile/src/shared/contactListHtml.ts.
import type { ContactList, ContactListEntry, ContactListPerson } from "./contactList";
import { LAYOUT, OWN_PHOTO_ROW_PAD, embeddedPhoto, headerLines, type ContactListPage, type LoadedPhotos } from "./contactListPages";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Every value on the list goes through here; nothing a person entered reaches the page as markup. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

const L = LAYOUT;

export const CONTACT_LIST_CSS = `
.cl-page { box-sizing: border-box; position: relative; width: ${L.pageWidth}pt; height: ${L.pageHeight - 1}pt; padding: ${L.margin}pt; overflow: hidden; background: white; color: black; font: ${L.fontSize}pt/${L.line}pt -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif; break-after: page; page-break-after: always; }
.cl-page:last-child { break-after: auto; page-break-after: auto; }
.cl-page * { box-sizing: border-box; margin: 0; padding: 0; font-family: inherit; }
.cl-header { padding-bottom: ${L.headerGap - 5}pt; margin-bottom: 4pt; border-bottom: 1pt solid black; }
.cl-header p { line-height: ${L.headerLine}pt; overflow-wrap: anywhere; }
.cl-header .cl-church { font-size: 11pt; font-weight: 700; }
.cl-columns { display: flex; height: ${L.line}pt; font-size: 7.5pt; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
.cl-entry { break-inside: avoid; page-break-inside: avoid; padding-top: 5pt; margin-bottom: ${L.entryGap - 6}pt; border-top: 0.5pt solid black; }
.cl-title { height: ${L.titleLine - 5}pt; font-size: 11pt; line-height: ${L.titleLine - 5}pt; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cl-body { position: relative; }
.cl-photos .cl-body, .cl-photos.cl-columns { padding-left: ${L.photoColumn}pt; }
.cl-shared .cl-body { min-height: ${L.householdPhoto}pt; }
.cl-household { position: absolute; left: 0; top: 2pt; width: ${L.householdPhoto - 4}pt; height: ${L.householdPhoto - 4}pt; object-fit: cover; border: 0.5pt solid black; border-radius: 4pt; }
.cl-person { position: relative; display: flex; align-items: flex-start; }
.cl-own .cl-person { min-height: ${L.photoRow}pt; padding-top: ${OWN_PHOTO_ROW_PAD}pt; }
.cl-avatar { position: absolute; left: -${L.photoColumn - 22}pt; top: 2pt; width: ${L.photoRow - 4}pt; height: ${L.photoRow - 4}pt; border: 0.5pt solid black; border-radius: 50%; object-fit: cover; text-align: center; line-height: ${L.photoRow - 5}pt; font-weight: 700; }
.cl-name { flex: none; width: ${L.nameWidth}pt; padding-right: ${L.columnPad}pt; font-weight: 600; overflow-wrap: anywhere; }
.cl-phone { flex: none; width: ${L.phoneWidth}pt; white-space: nowrap; }
.cl-email { flex: 1; min-width: 0; padding-right: ${L.columnPad}pt; overflow-wrap: anywhere; }
.cl-birthday { flex: none; width: ${L.birthdayWidth}pt; white-space: nowrap; }
.cl-detail { overflow-wrap: anywhere; }
.cl-footer { position: absolute; left: 0; right: 0; bottom: ${L.margin - 8}pt; text-align: center; line-height: ${L.line}pt; }
`.trim();

function personRow(person: ContactListPerson, ownPhotos: boolean, photos: LoadedPhotos): string {
  const photo = ownPhotos ? embeddedPhoto(photos, person.photo) : null;
  const avatar = !ownPhotos
    ? ""
    : photo
      ? `<img class="cl-avatar" alt="" src="${photo}">`
      : `<span class="cl-avatar">${escapeHtml(person.initials)}</span>`;
  return (
    `<div class="cl-person">${avatar}` +
    `<span class="cl-name">${escapeHtml(person.name)}</span>` +
    `<span class="cl-phone">${person.phone ? escapeHtml(person.phone) : ""}</span>` +
    `<span class="cl-email">${person.email ? escapeHtml(person.email) : ""}</span>` +
    `<span class="cl-birthday">${person.birthday ? escapeHtml(person.birthday) : ""}</span>` +
    `</div>`
  );
}

function entryHtml(entry: ContactListEntry, withPhotos: boolean, photos: LoadedPhotos): string {
  // A household photo that did not load gives way to each person's own, as a household with no photo does.
  const householdPhoto = withPhotos ? embeddedPhoto(photos, entry.householdPhoto) : null;
  const ownPhotos = withPhotos && !householdPhoto;
  const details = [
    entry.alsoListed.length ? escapeHtml(entry.alsoListed.join(", ")) : null,
    entry.homePhone ? `Home ${escapeHtml(entry.homePhone)}` : null,
    entry.address ? escapeHtml(entry.address) : null,
    entry.anniversary ? `Anniversary ${escapeHtml(entry.anniversary)}` : null,
  ].filter(Boolean);
  return (
    `<section class="cl-entry${withPhotos ? " cl-photos" : ""}${ownPhotos ? " cl-own" : ""}${householdPhoto ? " cl-shared" : ""}">` +
    `<h2 class="cl-title">${escapeHtml(entry.title)}</h2>` +
    `<div class="cl-body">` +
    (householdPhoto ? `<img class="cl-household" alt="" src="${householdPhoto}">` : "") +
    entry.people.map((person) => personRow(person, ownPhotos, photos)).join("") +
    details.map((detail) => `<p class="cl-detail">${detail}</p>`).join("") +
    `</div></section>`
  );
}

/**
 * `photos` maps a photo's link to the small JPEG the device made of it, as a data URI. A link with
 * no photo there prints as the directory shows no photo: initials for a person, each person's own
 * photo for a household.
 */
export function contactListHtml(
  list: ContactList,
  pages: ContactListPage[],
  { withPhotos, photos }: { withPhotos: boolean; photos: LoadedPhotos },
): { css: string; body: string; document: string } {
  const [church, ...rest] = headerLines(list);
  const header =
    `<header class="cl-header"><p class="cl-church">${escapeHtml(church ?? "")}</p>` +
    rest.map((line) => `<p>${escapeHtml(line)}</p>`).join("") +
    `</header>` +
    `<div class="cl-columns${withPhotos ? " cl-photos" : ""}"><span class="cl-name">Name</span><span class="cl-phone">Mobile</span>` +
    `<span class="cl-email">Email</span><span class="cl-birthday">Birthday</span></div>`;
  const body = pages
    .map(
      (page) =>
        `<div class="cl-page">${header}` +
        page.entries.map((entry) => entryHtml(entry, withPhotos, photos)).join("") +
        `<footer class="cl-footer">Page ${page.number} of ${page.of}</footer></div>`,
    )
    .join("");
  const document =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Contact list</title>` +
    `<style>@page { size: letter; margin: 0; } html, body { margin: 0; padding: 0; } ${CONTACT_LIST_CSS}</style>` +
    `</head><body>${body}</body></html>`;
  return { css: CONTACT_LIST_CSS, body, document };
}
