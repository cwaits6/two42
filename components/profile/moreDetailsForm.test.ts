import { describe, expect, it } from "vitest";
import {
  moreDetailsDatabaseError,
  moreDetailsFromProfile,
  moreDetailsUpdates,
  servicesFor,
} from "./moreDetailsForm";

describe("moreDetailsFromProfile", () => {
  it("adds nothing for a profile without the details", () => {
    expect(moreDetailsFromProfile({})).toEqual({ sayName: null, workEmail: null, website: null, social: [] });
  });

  it("opens each saved detail, social profiles in the fixed order", () => {
    const state = moreDetailsFromProfile({
      phonetic_last_name: "MUR-fee",
      website_url: "https://example.test",
      website_kind: null,
      social_profiles: { x: "sio", facebook: "sio.m" },
    });
    expect(state.sayName).toEqual({ first: "", last: "MUR-fee" });
    expect(state.website).toEqual({ url: "https://example.test", kind: "website" });
    expect(state.social.map((row) => row.service)).toEqual(["facebook", "x"]);
  });
});

describe("moreDetailsUpdates", () => {
  it("saves a removed or blank detail as no value", () => {
    const { columns, errors } = moreDetailsUpdates({
      sayName: { first: " ", last: "" },
      workEmail: "",
      website: { url: "  ", kind: "business" },
      social: [{ key: 0, service: "x", value: " " }],
    });
    expect(errors).toEqual({});
    expect(columns).toEqual({
      phonetic_first_name: null,
      phonetic_last_name: null,
      work_email: null,
      website_url: null,
      website_kind: null,
      social_profiles: null,
    });
  });

  it("asks for a service before a username", () => {
    const { errors } = moreDetailsUpdates({
      sayName: null,
      workEmail: null,
      website: null,
      social: [{ key: 3, service: null, value: "sio" }],
    });
    expect(errors).toEqual({ social_service_3: "Choose a service." });
  });
});

describe("servicesFor", () => {
  it("leaves out services other rows hold, but keeps a row's own", () => {
    const state = moreDetailsFromProfile({ social_profiles: { facebook: "a", x: "b" } });
    const names = servicesFor(state, "x").map((s) => s.service);
    expect(names).toContain("x");
    expect(names).not.toContain("facebook");
    expect(servicesFor(state, null)).toHaveLength(7);
  });
});

describe("moreDetailsDatabaseError", () => {
  it("names the field a check refused, and nothing for other errors", () => {
    expect(
      moreDetailsDatabaseError({ code: "23514", message: 'violates check constraint "profiles_website_url_check"' }),
    ).toEqual({ website_url: "Use an address that starts with https://." });
    expect(moreDetailsDatabaseError({ code: "42501", message: "denied" })).toBeNull();
    expect(moreDetailsDatabaseError(null)).toBeNull();
  });
});
