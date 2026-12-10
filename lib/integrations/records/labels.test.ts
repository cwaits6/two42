import { describe, expect, it } from "vitest";
import { changeableFilled, isLocked, type ProfileRecords, recordsLabel } from "./labels";

const records: ProfileRecords = {
  settings: { name: "locked", phone_mobile: "member", birthday: "member", photo: "member", title: "locked" },
  values: {
    name: { state: "records", churchValue: { first_name: "Ada", last_name: "Lovelace" } },
    preferred_name: { state: "records", churchValue: { preferred_name: "Addie" } },
    phone_mobile: { state: "records", churchValue: { phone_mobile: "+15125550199" } },
    birthday: { state: "cleared", churchValue: { birth_month: 12, birth_day: 10, birth_year: null } },
    photo: { state: "changed", churchValue: { photo: "77", avatar_url: null } },
  },
  noticeDue: true,
};

describe("recordsLabel", () => {
  it("locks a locked field only for a person whose value came from the records", () => {
    expect(isLocked(records, "name")).toBe(true);
    expect(isLocked(records, "title")).toBe(false);
    expect(isLocked(null, "name")).toBe(false);
  });

  it("never locks the preferred name", () => {
    expect(recordsLabel({ ...records, settings: { ...records.settings } }, "preferred_name")).toEqual({ kind: "records" });
  });

  it("offers the church's value back after a clear", () => {
    expect(recordsLabel(records, "birthday")).toEqual({
      kind: "changed",
      churchValue: { birth_month: 12, birth_day: 10, birth_year: null },
    });
  });

  it("shows nothing under a clear the church has no value behind", () => {
    const cleared: ProfileRecords = {
      ...records,
      values: { ...records.values, phone_work: { state: "cleared", churchValue: {} } },
    };
    expect(recordsLabel(cleared, "phone_work")).toBeNull();
    expect(recordsLabel({ ...records, values: { birthday: { state: "cleared", churchValue: { birth_month: null } } } }, "birthday"))
      .toBeNull();
  });

  it("offers no church photo it hasn't stored", () => {
    expect(recordsLabel(records, "photo")).toEqual({ kind: "changed", churchValue: null });
  });
});

describe("changeableFilled", () => {
  it("lists the filled details the member may change, never a locked one", () => {
    expect(changeableFilled(records).map((f) => f.label)).toEqual(["Preferred name", "Mobile phone"]);
  });

  it("names the household's anniversary from the household's records, linking to the Household tab", () => {
    const settings = { ...records.settings, anniversary: "member", grade: "member" } as const;
    const person: ProfileRecords = {
      ...records,
      settings,
      values: { ...records.values, grade: { state: "records", churchValue: { graduation_year: 2031 } } },
    };
    const householdRecords: ProfileRecords = {
      settings,
      values: {
        anniversary: { state: "records", churchValue: { anniversary_month: 6, anniversary_day: 1, anniversary_year: 1985 } },
      },
      noticeDue: false,
    };
    const listed = changeableFilled(person, { records: householdRecords, canEdit: true });
    expect(listed.find((f) => f.field === "anniversary")).toEqual({
      field: "anniversary",
      label: "Anniversary",
      href: "?tab=household#anniversary_month",
    });
    expect(listed.map((f) => f.field)).not.toContain("grade");
  });

  it("never names the household's anniversary to a member who cannot edit the household", () => {
    const settings = { ...records.settings, anniversary: "member" } as const;
    const householdRecords: ProfileRecords = {
      settings,
      values: {
        anniversary: { state: "records", churchValue: { anniversary_month: 6, anniversary_day: 1, anniversary_year: 1985 } },
      },
      noticeDue: false,
    };
    const listed = changeableFilled({ ...records, settings }, { records: householdRecords, canEdit: false });
    expect(listed.map((f) => f.label)).toEqual(["Preferred name", "Mobile phone"]);
  });

  it("never names the anniversary from a person's own old source", () => {
    const person: ProfileRecords = {
      ...records,
      settings: { ...records.settings, anniversary: "member" },
      values: {
        ...records.values,
        anniversary: { state: "records", churchValue: { anniversary_month: 6, anniversary_day: 1, anniversary_year: 1985 } },
      },
    };
    expect(changeableFilled(person, { records: null, canEdit: true }).map((f) => f.field)).not.toContain(
      "anniversary",
    );
  });

  it("names the household's address and home phone the church filled in, linking to the Household tab", () => {
    const householdRecords: ProfileRecords = {
      settings: { address: "member", phone_home: "member" },
      values: {
        address: { state: "records", churchValue: { address_line1: "12 Oak St", city: "Austin" } },
        phone_home: { state: "records", churchValue: { phone_home: "+15125550100" } },
      },
      noticeDue: false,
    };
    const listed = (canEdit: boolean, household: ProfileRecords | null = householdRecords) =>
      changeableFilled(records, { records: household, canEdit }).filter(
        (f) => f.field === "address" || f.field === "phone_home",
      );
    expect(listed(true)).toEqual([
      { field: "address", label: "Address", href: "?tab=household#address_line1" },
      { field: "phone_home", label: "Home phone", href: "?tab=household#phone_home" },
    ]);
    expect(listed(false)).toEqual([]);
    expect(listed(true, null)).toEqual([]);
    expect(changeableFilled(records).map((f) => f.label)).toEqual(["Preferred name", "Mobile phone"]);
  });

  it("never names a household address or home phone the household changed or cleared", () => {
    const householdRecords: ProfileRecords = {
      settings: { address: "member", phone_home: "member" },
      values: {
        address: { state: "changed", churchValue: { address_line1: "12 Oak St" } },
        phone_home: { state: "cleared", churchValue: { phone_home: "+15125550100" } },
      },
      noticeDue: false,
    };
    expect(changeableFilled(records, { records: householdRecords, canEdit: true }).map((f) => f.label)).toEqual([
      "Preferred name",
      "Mobile phone",
    ]);
  });
});
