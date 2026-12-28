import { isPdf } from "@/lib/serving/pdfContent";
import { PDF_MAX_BYTES, TEAM_PAGE_COPY, pdfFailure } from "@/lib/serving/teamPage";
import { uploadTeamPdf } from "@/lib/storage/upload";

/** Why a chosen file can't be added, before anything is sent; null when it can. */
export async function pdfProblem(file: File): Promise<string | null> {
  if (file.size > PDF_MAX_BYTES) return TEAM_PAGE_COPY.pdfTooLarge;
  try {
    return isPdf(new Uint8Array(await file.arrayBuffer())) ? null : TEAM_PAGE_COPY.notPdf;
  } catch {
    return TEAM_PAGE_COPY.notPdf;
  }
}

/**
 * Uploads a PDF, then has the server check and list it. On a try again the
 * file may be stored, or even listed, already, so a refused upload does not
 * stop it: the server says what became of that id.
 *
 * @returns the sentence to show, or null when it is on the page
 */
export async function addTeamPdf(
  teamId: string,
  item: { id: string; title: string; file: File; again: boolean },
): Promise<string | null> {
  const stored = await uploadTeamPdf(teamId, item.id, item.file);
  if (!stored && !item.again) return TEAM_PAGE_COPY.pdfNotAdded;
  try {
    const response = await fetch(`/api/teams/${teamId}/files`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, title: item.title }),
    });
    const body = (await response.json().catch(() => null)) as { ok?: unknown } | null;
    return response.ok && body?.ok === true ? null : pdfFailure(response.status);
  } catch {
    return pdfFailure(null);
  }
}

/** Has the server remove deleted PDFs now. The nightly job removes what this leaves. */
export function cleanUpTeamFiles(): void {
  void fetch("/api/teams/files/clean-up", { method: "POST", keepalive: true }).catch(() => undefined);
}
