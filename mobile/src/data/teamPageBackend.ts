import type { TeamPageItem } from "@/shared/teamPage";

import type { WriteResult } from "./backend";
import type { Viewer } from "./types";

/** What a team's page holds to read. Each part is null when it couldn't be read, which never hides the other. */
export type TeamReading = {
  /** `text` is null for a team with no About. */
  about: { text: string | null } | null;
  /** In the order the editors set. */
  items: TeamPageItem[] | null;
};

export type NewTeamPdf = {
  id: string;
  title: string;
  pdf: ArrayBuffer;
  /** The same file was sent before under this id, so it may be stored, or even listed, already. */
  again: boolean;
};

/** A team's About, links and PDFs. The server decides who may read and change them. */
export type TeamPageBackend = {
  teamReading(viewer: Viewer, teamId: string): Promise<TeamReading>;
  /** Blank text clears About. */
  teamSaveAbout(teamId: string, about: string): Promise<WriteResult>;
  teamAddLink(teamId: string, link: { title: string; url: string }): Promise<WriteResult>;
  teamAddPdf(teamId: string, pdf: NewTeamPdf): Promise<WriteResult>;
  teamRenameItem(itemId: string, title: string): Promise<WriteResult>;
  /** Puts the team's items in this order. */
  teamReorderItems(teamId: string, itemIds: string[]): Promise<WriteResult>;
  teamDeleteItem(item: TeamPageItem): Promise<WriteResult>;
  /** A short-lived address for a PDF, asked for as it is tapped; null when it can't be opened. */
  teamPdfAddress(teamId: string, itemId: string): Promise<string | null>;
};
