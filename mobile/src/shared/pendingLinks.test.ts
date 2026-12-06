import { pendingLinks } from "./pendingLinks";

describe("pendingLinks", () => {
  it("gives each held link once", () => {
    pendingLinks.holdMember("/g/a/calendar/b");
    expect(pendingLinks.takeMember()).toBe("/g/a/calendar/b");
    expect(pendingLinks.takeMember()).toBeNull();
    pendingLinks.holdWeb("/g/a/prayer");
    expect(pendingLinks.takeWeb()).toBe("/g/a/prayer");
    expect(pendingLinks.takeWeb()).toBeNull();
  });

  it("keeps only the latest link of each kind", () => {
    pendingLinks.holdMember("/g/a/calendar/b");
    pendingLinks.holdMember("/g/a/announcements");
    expect(pendingLinks.takeMember()).toBe("/g/a/announcements");
  });
});
