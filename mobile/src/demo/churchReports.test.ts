import { ReadError } from "@/data/backend";

import { createDemoChurchReports, DEMO_REPORTS } from "./churchReports";

const demo = (isAdmin = true) => createDemoChurchReports({ isAdmin: () => isAdmin, photo: () => "file:///photo.jpg" });

it("has a report of each kind, a missing photo and something removed", async () => {
  const { reports, content, removed, photos, contentPhotos } = await demo().churchReports();
  expect(content.map((r) => r.kind)).toEqual(["prayer_request", "prayer_comment", "announcement_comment", "profile"]);
  expect(reports[0].earlier.length).toBeGreaterThan(0);
  expect(photos[reports[0].id].length).toBeLessThan(reports[0].photo_count);
  expect(contentPhotos[DEMO_REPORTS.profile]).toBe("file:///photo.jpg");
  expect(removed).toHaveLength(1);
});

it("lists what was deleted under Removed, and drops what was dismissed", async () => {
  const backend = demo();
  await expect(backend.deleteReported({ id: DEMO_REPORTS.message, kind: "message" })).resolves.toEqual({ ok: true, outcome: "deleted" });
  await backend.deleteReported({ id: DEMO_REPORTS.request, kind: "prayer_request" });
  await backend.dismissChurchReport({ id: DEMO_REPORTS.profile, kind: "profile" });
  const after = await backend.churchReports();
  expect(after.reports).toEqual([]);
  expect(after.content.map((r) => r.kind)).toEqual(["prayer_comment", "announcement_comment"]);
  expect(after.removed[0].id).toBe(DEMO_REPORTS.message);
  expect(after.deletedContent.map((r) => r.id)).toEqual([DEMO_REPORTS.request]);
  await expect(backend.deleteReported({ id: DEMO_REPORTS.message, kind: "message" })).resolves.toEqual({ ok: true, outcome: "closed" });
});

it("shows nothing to anyone but the church admin", async () => {
  const backend = demo(false);
  await expect(backend.churchReports()).rejects.toBeInstanceOf(ReadError);
  await expect(backend.dismissChurchReport({ id: DEMO_REPORTS.message, kind: "message" })).resolves.toMatchObject({ ok: false });
});
