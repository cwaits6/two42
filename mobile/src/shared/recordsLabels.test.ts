import { changeableFilled } from "@/shared/recordsLabels";
import type { ProfileRecords } from "@/shared/recordsTypes";

const person: ProfileRecords = {
  settings: { phone_mobile: "member" },
  values: { phone_mobile: { state: "records", churchValue: { phone_mobile: "+15125550199" } } },
  noticeDue: true,
};
const household = (address: "records" | "changed", phone: "records" | "cleared"): ProfileRecords => ({
  settings: { address: "member", phone_home: "member" },
  values: {
    address: { state: address, churchValue: { address_line1: "12 Oak St", city: "Austin" } },
    phone_home: { state: phone, churchValue: { phone_home: "+15125550100" } },
  },
  noticeDue: false,
});

describe("changeableFilled", () => {
  it("names the household's address and home phone the church filled in, linking to the household form", () => {
    expect(changeableFilled(person, { records: household("records", "records"), canEdit: true })).toEqual([
      { field: "phone_mobile", label: "Mobile phone", href: "#phone_mobile" },
      { field: "address", label: "Address", href: "?tab=household#address_line1" },
      { field: "phone_home", label: "Home phone", href: "?tab=household#phone_home" },
    ]);
  });

  it("names them only to a member who may edit the household, and only from the household's records", () => {
    const own = ["Mobile phone"];
    const labels = (...args: Parameters<typeof changeableFilled>) => changeableFilled(...args).map((f) => f.label);
    expect(labels(person, { records: household("records", "records"), canEdit: false })).toEqual(own);
    expect(labels(person, { records: null, canEdit: true })).toEqual(own);
    expect(labels(person)).toEqual(own);
  });

  it("never names one the household changed or cleared", () => {
    expect(
      changeableFilled(person, { records: household("changed", "cleared"), canEdit: true }).map((f) => f.label),
    ).toEqual(["Mobile phone"]);
  });
});
