import type { ContentReport, ContentReportsBackend } from "@/data/contentReports";
import { namedBlocked, REPORT_OWN } from "@/data/contentReports";
import type { NameParts } from "@/shared/names";

export type DemoContentReport = { reporterId: string; report: ContentReport };

/** Content reports for the demo build, kept in memory; a repeat report keeps the first, as the server's does. */
export function createDemoContentReports(world: {
  name(id: string): NameParts | undefined;
  /** Who wrote the reported thing, when the demo knows; the viewer's own is refused. */
  authorOf(report: ContentReport): string | null;
}): ContentReportsBackend & { contentReports(): DemoContentReport[] } {
  const reports: DemoContentReport[] = [];
  return {
    async reportContent(viewer, report) {
      if (world.authorOf(report) === viewer.userId) return { ok: false, message: REPORT_OWN };
      const repeat = reports.some((r) => r.reporterId === viewer.userId && r.report.kind === report.kind && r.report.id === report.id);
      if (!repeat) reports.push({ reporterId: viewer.userId, report: { ...report } });
      return { ok: true };
    },
    async blockedNames(_viewer, ids) {
      return ids.map((id) => namedBlocked(id, world.name(id)));
    },
    contentReports: () => [...reports],
  };
}
