import type { MessageReport } from "@/data/messages/reportRequest";
import type { MessagesSafetyBackend, ReportPhoto } from "@/data/messages/safety";
import type { Viewer } from "@/data/types";

/** What the demo kept of a report, for tests. */
export type DemoReport = { reporterId: string; report: MessageReport; photosSent: number };

/** Report and block for the demo build: reports are accepted and kept in memory, as are each viewer's blocks. */
export function createDemoSafety(): MessagesSafetyBackend & {
  reports(): DemoReport[];
  /** Either person has blocked the other, for the demo's messages to refuse what the server would. */
  blockedBetween(a: string, b: string): boolean;
  /** Whether `blockerId` blocked `personId`, for the demo's prayer and announcement reads to hide what the database would. */
  blocks(blockerId: string, personId: string): boolean;
} {
  const reports: DemoReport[] = [];
  const sentSlots = new WeakMap<DemoReport, Set<number>>();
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
      // A repeat report of the same message keeps the first, as the server's does, and sends only the
      // photo copies still missing.
      const first = reports.find((r) => r.reporterId === viewer.userId && r.report.messageId === report.messageId);
      const kept = first ?? { reporterId: viewer.userId, report, photosSent: 0 };
      const sent = first ? (sentSlots.get(first) ?? new Set<number>()) : new Set<number>();
      for (let n = 0; n < kept.report.photoCount; n += 1) {
        if (!sent.has(n) && photos[n] && (await photos[n]().catch(() => null))) sent.add(n);
      }
      kept.photosSent = sent.size;
      sentSlots.set(kept, sent);
      if (!first) reports.push(kept);
      return { ok: true as const, photosNotSent: kept.report.photoCount - sent.size };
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
    blocks: (blockerId, personId) => blocks.get(blockerId)?.has(personId) ?? false,
    blockedBetween: (a, b) => (blocks.get(a)?.has(b) ?? false) || (blocks.get(b)?.has(a) ?? false),
  };
}
