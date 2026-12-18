import { opensGroupSettings } from "@/app/(member)/g/[groupId]/group/index";

import { currentPage, groupPages } from "./groupPages";

// The Group tab's module is read only for its rule, not drawn.
jest.mock("@/services", () => ({}));
jest.mock("@/screens/TabHeader", () => ({ TabHeader: () => null }));

const group = (isLeader: boolean, permissions: string[] = []) => ({ groupId: "g1", isLeader, permissions });
const labels = (sections: ReturnType<typeof groupPages>) =>
  sections.map((section) => [section.title, section.pages.map((page) => page.label)]);

describe("groupPages", () => {
  it("lists a member's pages in the Group tab's order, at the Group tab's addresses", () => {
    const sections = groupPages(group(false), { serving: false, supperClub: false });
    expect(labels(sections)).toEqual([[null, ["Prayer", "Announcements", "Lessons", "Give", "About"]]]);
    expect(sections[0].pages.map((page) => page.href)).toEqual([
      "/g/g1/group/prayer",
      "/g/g1/announcements",
      "/g/g1/group/lessons",
      "/g/g1/group/give",
      "/g/g1/group/about",
    ]);
  });

  it("adds Serving and Supper club where the Group tab shows them", () => {
    const sections = groupPages(group(false), { serving: true, supperClub: true });
    expect(labels(sections)[0][1]).toEqual(["Prayer", "Announcements", "Lessons", "Serving", "Supper club", "Give", "About"]);
    expect(sections[0].pages.map((page) => page.icon)).toEqual(["prayer", "megaphone", "book", "handRaised", "dining", "gift", "info"]);
    expect(sections[0].pages.find((page) => page.key === "supper-club")?.href).toBe("/g/g1/group/supper-club");
  });

  it("shows Group settings under Leader to exactly those the Group tab shows it to", () => {
    for (const viewer of [group(true), group(false, ["members"]), group(false, ["teams"]), group(false, ["calendar"]), group(false)]) {
      const sections = groupPages(viewer, { serving: false, supperClub: false });
      const leader = sections.find((section) => section.title === "Leader");
      expect(!!leader).toBe(opensGroupSettings(viewer));
      if (leader) expect(leader.pages).toEqual([expect.objectContaining({ label: "Group settings", href: "/g/g1/group/settings" })]);
    }
  });
});

describe("currentPage", () => {
  const sections = groupPages(group(true), { serving: true, supperClub: false });

  it("marks the page the path is on, or one opened from it", () => {
    expect(currentPage(sections, "/g/g1/group/prayer")).toBe("prayer");
    expect(currentPage(sections, "/g/g1/announcements/a1")).toBe("announcements");
    expect(currentPage(sections, "/g/g1/group/settings/labels")).toBe("settings");
  });

  it("marks nothing on a tab's own page or a page whose name only starts the same", () => {
    expect(currentPage(sections, "/g/g1")).toBeNull();
    expect(currentPage(sections, "/g/g1/group")).toBeNull();
    expect(currentPage(sections, "/g/g1/group/give-later")).toBeNull();
  });
});
