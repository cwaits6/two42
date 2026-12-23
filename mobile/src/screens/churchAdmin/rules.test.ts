import { invitedNotSignedUp } from "@/data/churchAdminRows";
import type { FamilyMemberRelationship } from "@/data/types";

import { emailChange, householdChange } from "./adminProfile";
import { ADMIN_SECTIONS, waitingDetail } from "./sections";

describe("emailChange", () => {
  it("requires an address of someone who can sign in", () => {
    expect(emailChange("  ", "ann@example.test", false)).toEqual({ error: "Enter an email address." });
  });

  it("lets someone without an account have none", () => {
    expect(emailChange("", null, true)).toEqual({});
    expect(emailChange("", "old@example.test", true)).toEqual({ email: null });
  });

  it("refuses an address without a domain, as the web's form does", () => {
    expect(emailChange("ann@example", null, true)).toEqual({ error: "Enter an email address like name@example.com." });
  });

  it("sends the address only when it changed, compared and stored lowercased", () => {
    expect(emailChange(" Ann@Example.test ", "ann@example.test", false)).toEqual({});
    expect(emailChange("New@Example.test", "ann@example.test", false)).toEqual({ email: "new@example.test" });
  });
});

describe("householdChange", () => {
  const at = (familyId: string | null, relationship: FamilyMemberRelationship | null = null) => ({ familyId, relationship });

  it("sends the household only when it changed", () => {
    expect(householdChange(at("f1"), at("f1"), false)).toEqual({});
    expect(householdChange(at(null), at("f1"), false)).toEqual({ family_id: null });
    expect(householdChange(at("f2"), at(null), false)).toEqual({ family_id: "f2" });
  });

  it("sends the relationship of someone without an account with a new household, or on its own when only it changed", () => {
    expect(householdChange(at("f2", "child"), at(null), true)).toEqual({ family_id: "f2", relationship: "child" });
    expect(householdChange(at("f1", "parent"), at("f1", "child"), true)).toEqual({ relationship: "parent" });
    expect(householdChange(at("f1", "child"), at("f1", "child"), true)).toEqual({});
  });

  it("leaves the stored relationship when they are taken out, and never sends one for someone with an account", () => {
    expect(householdChange(at(null), at("f1", "child"), true)).toEqual({ family_id: null });
    expect(householdChange(at("f2", "child"), at("f1", "primary"), false)).toEqual({ family_id: "f2" });
  });
});

describe("invitedNotSignedUp", () => {
  it("leaves out an invite to an address a member holds, whatever its case", () => {
    const invites = [
      { id: "i1", email: "a@example.test" },
      { id: "i2", email: "B@example.test" },
    ];
    expect(invitedNotSignedUp(invites, [{ email: "b@EXAMPLE.test" }, { email: null }]).map((i) => i.id)).toEqual(["i1"]);
  });
});

describe("Church admin sections", () => {
  it("keeps the web's order, with every section in the app", () => {
    expect(ADMIN_SECTIONS.map((s) => [s.label, "route" in s ? "app" : "web"])).toEqual([
      ["Members", "app"],
      ["Households", "app"],
      ["Groups", "app"],
      ["Requests", "app"],
      ["Usage", "app"],
      ["Church settings", "app"],
    ]);
  });

  it("shows a count only when something is waiting", () => {
    expect(waitingDetail(3)).toBe("3 waiting");
    expect(waitingDetail(0)).toBeNull();
    expect(waitingDetail(null)).toBeNull();
  });
});
