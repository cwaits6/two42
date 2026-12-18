import type { MessageReport } from "@/data/messages/reportRequest";
import type { MessagesSafetyBackend, ReportPhoto } from "@/data/messages/safety";
import type { Viewer } from "@/data/types";

/** What the demo kept of a report, for tests. */
export type DemoReport = { reporterId: string; report: MessageReport; photosSent: number };

/** Report and block for the demo build: reports are accepted and kept in memory, as are each viewer's blocks. */
export function createDemoSafety(): MessagesSafetyBackend & { reports(): DemoReport[] } {
  const reports: DemoReport[] = [];
  const blocks = new Map<string, Set<string>>();
  const blocksOf = (viewer: Viewer) => {
    let mine = blocks.get(viewer.userId);
    if (!mine) {
      mine = new Set();
      blocks.set(viewer.userId, mine);
    }
    return mine;
  };

  return {
    async reportMessage(viewer: Viewer, report: MessageReport, photos: readonly ReportPhoto[]) {
      // A repeat report of the same message returns the first, as the server's does.
      const first = reports.find((r) => r.reporterId === viewer.userId && r.report.messageId === report.messageId);
      if (first) return { ok: true as const, photosNotSent: 0 };
      let sent = 0;
      for (let n = 0; n < report.photoCount; n += 1) {
        if (photos[n] && (await photos[n]().catch(() => null))) sent += 1;
      }
      reports.push({ reporterId: viewer.userId, report, photosSent: sent });
      return { ok: true as const, photosNotSent: report.photoCount - sent };
    },
    async blockedPeople(viewer) {
      return [...blocksOf(viewer)];
    },
    async blockPerson(viewer, personId) {
      if (personId === viewer.userId) return { ok: false as const, message: "Couldn't block that person. Try again." };
      blocksOf(viewer).add(personId);
      return { ok: true as const };
    },
    async unblockPerson(viewer, personId) {
      blocksOf(viewer).delete(personId);
      return { ok: true as const };
    },
    reports: () => [...reports],
  };
}
