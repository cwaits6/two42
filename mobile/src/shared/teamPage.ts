// Copied from lib/serving/teamPage.ts in the web app; keep the two in step.
// A team's About, links and PDFs: the copy, the limits and what each refusal
// says. The database and Storage hold every limit; these only say it sooner.

export interface TeamPageItem {
  id: string;
  kind: "link" | "pdf";
  title: string;
  /** A link's address; null for a PDF. */
  url: string | null;
}

export const ABOUT_MAX = 5000;
export const TITLE_MAX = 80;
export const LINK_MAX = 2048;
export const ITEMS_MAX = 10;
export const PDF_MAX_BYTES = 10 * 1024 * 1024;
export const TEAM_FILES_BUCKET = "team-files";
/** A PDF is signed when it is tapped, so no link to it outlives a delete by more than this. */
export const PDF_LINK_SECONDS = 60;

export const TEAM_PAGE_COPY = {
  about: "About",
  files: "Files and links",
  editAbout: "Edit About",
  addLink: "Add link",
  addPdf: "Add PDF",
  editTitle: "Edit title",
  moveUp: "Move up",
  moveDown: "Move down",
  delete: "Delete",
  save: "Save",
  cancel: "Cancel",
  title: "Title",
  link: "Link",
  pdf: "PDF",
  empty: "No files or links yet.",
  aboutTooLong: "About can be up to 5,000 characters.",
  titleMissing: "Title is required.",
  titleTooLong: "Title can be up to 80 characters.",
  linkInvalid: "Enter a link that starts with https://.",
  linkTooLong: "Link can be up to 2,048 characters.",
  notPdf: "Choose a PDF.",
  pdfTooLarge: "Choose a PDF of 10 MB or smaller.",
  full: "A team can have up to 10 files and links. Delete one to add another.",
  aboutNotSaved: "Couldn't save About. Try again.",
  linkNotAdded: "Couldn't add the link. Try again.",
  pdfNotAdded: "Couldn't add the PDF. Try again.",
  titleNotSaved: "Couldn't save the title. Try again.",
  orderNotSaved: "Couldn't reorder the files and links. Try again.",
  aboutNotLoaded: "Couldn't load About. Try again.",
  filesNotLoaded: "Couldn't load the files and links. Try again.",
} as const;

export const deleteQuestion = (title: string) => `Delete ${title}?`;
export const notDeleted = (title: string) => `Couldn't delete ${title}. Try again.`;
export const notOpened = (title: string) => `Couldn't open ${title}. Try again.`;

// The database counts whole characters; .length would count an emoji as two.
const characters = (text: string) => [...text].length;

export function aboutProblem(about: string): string | null {
  return characters(about.trim()) > ABOUT_MAX ? TEAM_PAGE_COPY.aboutTooLong : null;
}

export function titleProblem(title: string): string | null {
  const length = characters(title.trim());
  if (length === 0) return TEAM_PAGE_COPY.titleMissing;
  return length > TITLE_MAX ? TEAM_PAGE_COPY.titleTooLong : null;
}

/** The address as it is saved. The database takes the scheme in lower case only. */
export function linkAddress(url: string): string {
  return url.trim().replace(/^https:/i, "https:");
}

export function linkProblem(url: string): string | null {
  const link = linkAddress(url);
  if (!/^https:\/\/[^\s/?#]+\S*$/.test(link)) return TEAM_PAGE_COPY.linkInvalid;
  return characters(link) > LINK_MAX ? TEAM_PAGE_COPY.linkTooLong : null;
}

type Failure = { code?: string | null } | null | undefined;

const FULL = "TP002";

/** What to tell an editor whose link was not added. */
export function linkFailure(error: Failure): string {
  return error?.code === FULL ? TEAM_PAGE_COPY.full : TEAM_PAGE_COPY.linkNotAdded;
}

/** What to tell an editor whose uploaded PDF the server did not list, by its answer. */
export function pdfFailure(status: number | null): string {
  if (status === 409) return TEAM_PAGE_COPY.full;
  if (status === 422) return TEAM_PAGE_COPY.notPdf;
  return TEAM_PAGE_COPY.pdfNotAdded;
}

/** The items' ids with one moved a place up or down; the same order when it is at that end or gone. */
export function movedOrder(ids: readonly string[], id: string, by: -1 | 1): string[] {
  const order = [...ids];
  const from = order.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= order.length) return order;
  [order[from], order[to]] = [order[to], order[from]];
  return order;
}
