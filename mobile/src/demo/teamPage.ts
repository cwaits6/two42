// A team's About, links and PDFs for the demo backend, kept for the session.
// The seed has none, so what the Welcome Team shows is the demo's own.
import type { TeamPageBackend } from "@/data/teamPageBackend";
import {
  ITEMS_MAX,
  TEAM_PAGE_COPY as COPY,
  aboutProblem,
  linkProblem,
  notDeleted,
  titleProblem,
  type TeamPageItem,
} from "@/shared/teamPage";

export type DemoTeamPages = {
  backend: TeamPageBackend;
  /** The team has an About, a link or a PDF, which opens its page to everyone in the group. */
  hasReading: (teamId: string) => boolean;
  /** Deleting a team takes its page with it. */
  drop: (teamId: string) => void;
};

export function createDemoTeamPages(seededTeam: string): DemoTeamPages {
  const abouts = new Map<string, string>([
    [
      seededTeam,
      "We open the doors, hand out name tags and help new people find a seat.\n\nArrive 20 minutes early. The plan for the term is at https://docs.two42.io.",
    ],
  ]);
  const lists = new Map<string, TeamPageItem[]>([
    [
      seededTeam,
      [
        { id: "7b000000-0000-0000-0000-000000000001", kind: "link", title: "Welcome slides", url: "https://docs.two42.io" },
        { id: "7b000000-0000-0000-0000-000000000002", kind: "pdf", title: "Name tag guide", url: null },
      ],
    ],
  ]);
  let next = 2;
  const itemsOf = (teamId: string) => lists.get(teamId) ?? [];
  const find = (itemId: string) => [...lists.values()].flat().find((item) => item.id === itemId);
  const refused = (message: string) => ({ ok: false as const, message });

  function add(teamId: string, item: TeamPageItem, failed: string) {
    if (titleProblem(item.title)) return refused(failed);
    if (itemsOf(teamId).length >= ITEMS_MAX) return refused(COPY.full);
    lists.set(teamId, [...itemsOf(teamId), item]);
    return { ok: true as const };
  }

  return {
    hasReading: (teamId) => abouts.has(teamId) || itemsOf(teamId).length > 0,
    drop(teamId) {
      abouts.delete(teamId);
      lists.delete(teamId);
    },
    backend: {
      async teamReading(_viewer, teamId) {
        return { about: { text: abouts.get(teamId) ?? null }, items: itemsOf(teamId).map((item) => ({ ...item })) };
      },
      async teamSaveAbout(teamId, about) {
        if (aboutProblem(about)) return refused(COPY.aboutNotSaved);
        if (about.trim()) abouts.set(teamId, about.trim());
        else abouts.delete(teamId);
        return { ok: true };
      },
      async teamAddLink(teamId, { title, url }) {
        if (linkProblem(url)) return refused(COPY.linkNotAdded);
        return add(teamId, { id: `7b000000-0000-0000-0000-${String(++next).padStart(12, "0")}`, kind: "link", title, url }, COPY.linkNotAdded);
      },
      async teamAddPdf(teamId, { id, title }) {
        const listed = find(id);
        if (listed) listed.title = title;
        return listed ? { ok: true } : add(teamId, { id, kind: "pdf", title, url: null }, COPY.pdfNotAdded);
      },
      async teamRenameItem(itemId, title) {
        const item = find(itemId);
        if (!item || titleProblem(title)) return refused(COPY.titleNotSaved);
        item.title = title;
        return { ok: true };
      },
      async teamReorderItems(teamId, itemIds) {
        const place = (item: TeamPageItem) => (itemIds.includes(item.id) ? itemIds.indexOf(item.id) : itemIds.length);
        lists.set(teamId, [...itemsOf(teamId)].sort((a, b) => place(a) - place(b)));
        return { ok: true };
      },
      async teamDeleteItem(item) {
        for (const [teamId, items] of lists) lists.set(teamId, items.filter((i) => i.id !== item.id));
        return find(item.id) ? refused(notDeleted(item.title)) : { ok: true };
      },
      // The demo stores no file to open.
      async teamPdfAddress() {
        return null;
      },
    },
  };
}
