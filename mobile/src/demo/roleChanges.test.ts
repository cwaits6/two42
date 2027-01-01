import type { Viewer } from "@/data/types";

import { createDemoRoleChanges } from "./roleChanges";

const admin = { userId: "me", role: "admin", timeZone: "America/Chicago" } as Viewer;

it("fills more than one page, each line once", async () => {
  const demo = createDemoRoleChanges();
  const first = await demo.roleChanges(admin, null);
  expect(first.lines).toHaveLength(50);
  const second = await demo.roleChanges(admin, first.next);
  expect(second.next).toBeNull();
  const ids = [...first.lines, ...second.lines].map((line) => line.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(first.lines[0].text).toBe("Ethan Placeholder became a leader of Group A.");
});

it("shows a member nothing", async () => {
  await expect(createDemoRoleChanges().roleChanges({ ...admin, role: "member" }, null)).resolves.toEqual({ lines: [], next: null });
});
