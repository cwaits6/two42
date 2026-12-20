import { useRouter, type Href } from "expo-router";

import type { ReportKind } from "@/data/contentReports";
import { createStore } from "@/shared/store";

/** What the report screen shows of the thing reported. The server keeps its own copy; this is only for the reporter to see. */
export type ReportTarget = {
  kind: ReportKind;
  id: string;
  /** Who wrote it, as the viewer sees them. */
  writer: string;
  /** The text reported; empty for a profile. */
  text: string;
  /** Where it was posted, such as "Prayer request in Group A". */
  where: string;
};

// Held here rather than in the route's params, so a request's text never sits in a link.
const store = createStore<ReportTarget | null>(null);

export const reportTargets = { get: store.get, subscribe: store.subscribe };

export const REPORT_TITLES: Record<ReportKind, string> = {
  prayer_request: "Report prayer request",
  prayer_comment: "Report comment",
  announcement_comment: "Report comment",
  profile: "Report profile",
};

export const prayerRequestWhere = (groupName: string) => `Prayer request in ${groupName}`;
export const prayerCommentWhere = (groupName: string) => `Comment on a prayer request in ${groupName}`;
export const announcementCommentWhere = (title: string | undefined, groupName: string) =>
  title ? `Comment on the announcement “${title}” in ${groupName}` : `Comment on an announcement in ${groupName}`;
export const PROFILE_WHERE = "Profile and photo in the directory";

/** Opens the report screen for one post, comment or profile. */
export function useOpenReport(): (target: ReportTarget) => void {
  const router = useRouter();
  return (target) => {
    store.set(target);
    router.push(`/report?kind=${target.kind}&id=${encodeURIComponent(target.id)}` as Href);
  };
}

/** Forgets what was about to be reported, so the next member on this phone never sees it. */
export function forgetReportTarget(): void {
  store.set(null);
}

/** For tests. */
export function setReportTarget(target: ReportTarget | null): void {
  store.set(target);
}
