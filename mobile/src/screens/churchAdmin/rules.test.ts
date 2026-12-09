import { invitedNotSignedUp } from "@/data/churchAdminRows";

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
  it("sends the household only when it changed, and never for someone without an account", () => {
    expect(householdChange("f1", "f1", false)).toEqual({});
    expect(householdChange(null, "f1", false)).toEqual({ family_id: null });
    expect(householdChange("f2", null, false)).toEqual({ family_id: "f2" });
    expect(householdChange("f2", null, true)).toEqual({});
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
  it("keeps the web's order, with Members, Households, Groups and Requests in the app and the rest on the web", () => {
    expect(ADMIN_SECTIONS.map((s) => [s.label, "route" in s ? "app" : "web"])).toEqual([
      ["Members", "app"],
      ["Households", "app"],
      ["Groups", "app"],
      ["Requests", "app"],
      ["Usage", "web"],
      ["Church settings", "web"],
    ]);
  });

  it("shows a count only when something is waiting", () => {
    expect(waitingDetail(3)).toBe("3 waiting");
    expect(waitingDetail(0)).toBeNull();
    expect(waitingDetail(null)).toBeNull();
  });
});
