// Church admin's Reports for the demo backend, held in memory so the simulator flow can dismiss and
// delete them: one report of each kind, and one removed message. The people are the demo's own, and
// the texts are made up.
import type { ChurchReports, ChurchReportsBackend, OpenContentReport, OpenReport } from "@/data/churchReports";
import { ReadError } from "@/data/backend";
import { failureMessage } from "@/shared/errorCopy";
import type { NameParts } from "@/shared/names";

const who = (first_name: string, last_name: string): NameParts => ({ first_name, last_name, preferred_name: null, suffix: null });

const LOCAL_ADMIN = who("Local", "Admin");
const MIA = who("Mia", "Fakeworth");
const OWEN = who("Owen", "Testwell");

export const DEMO_REPORTS = {
  message: "5e000000-0000-0000-0000-000000000001",
  request: "5e000000-0000-0000-0000-000000000002",
  prayerComment: "5e000000-0000-0000-0000-000000000003",
  announcementComment: "5e000000-0000-0000-0000-000000000004",
  profile: "5e000000-0000-0000-0000-000000000005",
} as const;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export function createDemoChurchReports({
  isAdmin,
  photo,
  now = Date.now,
}: {
  isAdmin: () => boolean;
  /** A bundled picture, in place of a signed link. */
  photo: () => string | null;
  now?: () => number;
}): ChurchReportsBackend {
  const opened = now();
  const ago = (ms: number) => new Date(opened - ms).toISOString();

  let reports: OpenReport[] = [
    {
      id: DEMO_REPORTS.message,
      reported_text: "Sell your spot for the retreat to me or I will tell everyone.",
      photo_count: 2,
      note: "They keep asking, and I have said no twice.",
      created_at: ago(20 * MINUTE),
      message_deleted: false,
      reporter: MIA,
      sender: OWEN,
      earlier: [
        { position: 1, body: "Are you still going on the retreat?", has_photo: false, sender: OWEN },
        { position: 2, body: "Yes, we are both going.", has_photo: false, sender: MIA },
        { position: 3, body: null, has_photo: true, sender: OWEN },
      ],
    },
  ];
  const contentReport = (report: Pick<OpenContentReport, "id" | "kind" | "text"> & Partial<OpenContentReport>): OpenContentReport => ({
    author: null,
    anonymous: false,
    group_name: "Group A",
    parent_title: null,
    note: null,
    created_at: ago(DAY),
    reporter: who("Grace", "Testwell"),
    has_photo: false,
    ...report,
  });
  let content: OpenContentReport[] = [
    contentReport({
      id: DEMO_REPORTS.request,
      kind: "prayer_request",
      text: "Please pray for the family on Oak Street who are losing their house.",
      anonymous: true,
      note: "This shares something they told us in private.",
      created_at: ago(2 * 60 * MINUTE),
    }),
    contentReport({
      id: DEMO_REPORTS.prayerComment,
      kind: "prayer_comment",
      text: "You should have seen this coming.",
      author: who("Ethan", "Placeholder"),
      created_at: ago(5 * 60 * MINUTE),
    }),
    contentReport({
      id: DEMO_REPORTS.announcementComment,
      kind: "announcement_comment",
      text: "Nobody wants to come to this.",
      parent_title: "Summer picnic",
      reporter: null,
    }),
    contentReport({
      id: DEMO_REPORTS.profile,
      kind: "profile",
      text: "Henry Mockingham",
      author: who("Henry", "Mockingham"),
      group_name: null,
      note: "This is a photo of someone else.",
      has_photo: true,
      created_at: ago(2 * DAY),
    }),
  ];
  const removed: ChurchReports["removed"] = [
    {
      id: "5e000000-0000-0000-0000-000000000006",
      reported_text: "Buy tickets from this link today.",
      photo_count: 0,
      resolved_at: ago(4 * DAY),
      sender: null,
      resolver: LOCAL_ADMIN,
    },
  ];
  let deletedContent: ChurchReports["deletedContent"] = [];

  const exists = (id: string) => reports.some((r) => r.id === id) || content.some((r) => r.id === id);
  function close(id: string) {
    reports = reports.filter((r) => r.id !== id);
    content = content.filter((r) => r.id !== id);
  }

  return {
    async churchReports() {
      if (!isAdmin()) throw new ReadError("demo");
      const link = photo();
      return {
        reports,
        removed: [...removed],
        content,
        deletedContent,
        // The second photo never arrived, so a missing one shows too.
        photos: Object.fromEntries(reports.map((r) => [r.id, link ? [link] : []])),
        contentPhotos: Object.fromEntries(content.flatMap((r) => (r.has_photo && link ? [[r.id, link]] : []))),
      };
    },

    async dismissChurchReport(report) {
      if (!isAdmin()) return { ok: false, message: failureMessage("dismiss the report", 403) };
      close(report.id);
      return { ok: true };
    },

    async deleteReported(report) {
      if (!isAdmin()) return { ok: false, message: failureMessage("delete the message", 403) };
      if (!exists(report.id)) return { ok: true, outcome: "closed" };
      const resolved_at = new Date(now()).toISOString();
      const message = reports.find((r) => r.id === report.id);
      if (message) {
        const { id, reported_text, photo_count, sender } = message;
        removed.unshift({ id, reported_text, photo_count, sender, resolved_at, resolver: LOCAL_ADMIN });
      }
      const post = content.find((r) => r.id === report.id);
      if (post) {
        const { id, kind, author, anonymous, group_name, parent_title, text } = post;
        deletedContent = [{ id, kind, author, anonymous, group_name, parent_title, text, resolved_at, resolver: LOCAL_ADMIN }, ...deletedContent];
      }
      close(report.id);
      return { ok: true, outcome: "deleted" };
    },
  };
}
