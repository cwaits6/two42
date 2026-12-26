import { describe, expect, it } from "vitest";
import {
  chosenContact,
  contactItems,
  dialable,
  gettingThereChange,
  NO_CONTACT_VALUE,
  NO_GETTING_THERE,
  shownFields,
  type GettingThere,
} from "./gettingThere";

const person = (id: string, first: string, last: string, preferred: string | null = null) => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: preferred,
  suffix: null,
});
const NOTHING: GettingThere = { parking: null, entrance: null, accessibility: null, contact: null, phone: null };

describe("shownFields", () => {
  it("is null when no field has a value, so the section doesn't show", () => {
    expect(shownFields(null)).toBeNull();
    expect(shownFields(NOTHING)).toBeNull();
    expect(shownFields({ ...NOTHING, parking: "", entrance: " \n ", phone: "+15550100123" })).toBeNull();
  });

  it("keeps only the fields that have a value, in order, trimmed", () => {
    expect(shownFields({ ...NOTHING, accessibility: " Ramp at the back ", parking: "Lot B" })).toEqual({
      texts: [
        { label: "Parking", text: "Lot B" },
        { label: "Accessibility", text: "Ramp at the back" },
      ],
      contact: null,
    });
  });

  it("names the contact by the name they go by, with the number only when one was given", () => {
    const contact = person("u1", "Robert", "Bell", "Bob");
    expect(shownFields({ ...NOTHING, contact })).toEqual({ texts: [], contact: { name: "Bob Bell", phone: null } });
    expect(shownFields({ ...NOTHING, contact, phone: "+15550100123" })?.contact).toEqual({ name: "Bob Bell", phone: "+15550100123" });
  });
});

describe("gettingThereChange", () => {
  const loaded = { parking: "Lot B", entrance: null, accessibility: "Ramp", contact_profile_id: "u1" };

  it("is empty when nothing changed, whatever the spacing", () => {
    expect(gettingThereChange(loaded, loaded)).toEqual({});
    // What a failed save sent goes again, changed back or not.
    expect(gettingThereChange(loaded, loaded, ["parking", "contact_profile_id"])).toEqual({
      parking: loaded.parking,
      contact_profile_id: loaded.contact_profile_id,
    });
    expect(gettingThereChange({ ...loaded, parking: " Lot B ", entrance: "  " }, loaded)).toEqual({});
  });

  it("holds only the fields that changed, a cleared one as null", () => {
    expect(gettingThereChange({ ...loaded, parking: "", entrance: " Side door " }, loaded)).toEqual({ parking: null, entrance: "Side door" });
    expect(gettingThereChange({ ...loaded, contact_profile_id: null }, loaded)).toEqual({ contact_profile_id: null });
    expect(gettingThereChange({ ...NO_GETTING_THERE, contact_profile_id: "u2" }, NO_GETTING_THERE)).toEqual({ contact_profile_id: "u2" });
  });
});

describe("the contact choices", () => {
  const hosts = [person("u2", "Zoe", "Young"), person("u1", "Robert", "Bell", "Bob"), person("u3", "Ann", "Bell")];

  it("start with No contact, then the hosts by last name", () => {
    expect(contactItems(hosts)).toEqual([
      { value: NO_CONTACT_VALUE, label: "No contact" },
      { value: "u3", label: "Ann Bell" },
      { value: "u1", label: "Bob Bell" },
      { value: "u2", label: "Zoe Young" },
    ]);
    expect(contactItems([])).toEqual([{ value: NO_CONTACT_VALUE, label: "No contact" }]);
  });

  it("show a contact who is no longer a host as no contact", () => {
    expect(chosenContact("u1", hosts)).toBe("u1");
    expect(chosenContact("gone", hosts)).toBeNull();
    expect(chosenContact(null, hosts)).toBeNull();
  });
});

describe("dialable", () => {
  it("keeps the digits and a leading plus", () => {
    expect(dialable("+1 (555) 010-0123")).toBe("+15550100123");
    expect(dialable("555.010.0123")).toBe("5550100123");
  });
});
