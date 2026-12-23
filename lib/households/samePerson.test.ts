import { describe, expect, it } from "vitest";
import {
  listingChoice,
  matchingListings,
  samePersonBody,
  samePersonSaved,
  samePersonTitle,
  type HouseholdListing,
} from "./samePerson";

const ELI = { id: "eli", first_name: "Elijah", last_name: "Okafor", preferred_name: "Eli" };
const listing = (over: Partial<HouseholdListing> = {}): HouseholdListing => ({
  id: "l1",
  first_name: "Elijah",
  last_name: "Okafor",
  preferred_name: null,
  relationship: "child",
  birth_month: null,
  birth_day: null,
  claimed_profile_id: null,
  ...over,
});

describe("matchingListings", () => {
  it.each<[string, Partial<HouseholdListing>, boolean]>([
    ["the same first and last name", {}, true],
    ["the preferred name", { first_name: "Eli" }, true],
    ["other capitals and spaces at the ends", { first_name: " eLI ", last_name: " OKAFOR " }, true],
    ["no last name", { first_name: "Eli", last_name: null }, true],
    ["a blank last name", { last_name: " " }, true],
    ["another last name", { last_name: "Nash" }, false],
    ["another first name", { first_name: "Elias" }, false],
    ["only the listing's preferred name", { first_name: "E", preferred_name: "Eli" }, false],
    ["a listing tied to someone else", { claimed_profile_id: "other" }, false],
  ])("%s", (_name, over, matches) => {
    expect(matchingListings(ELI, [listing(over)])).toHaveLength(matches ? 1 : 0);
  });

  it("matches nothing once a listing there is the member's, even beside another with the name", () => {
    expect(matchingListings(ELI, [listing({ claimed_profile_id: "eli" }), listing({ id: "l2" })])).toEqual([]);
  });

  it("doesn't match a blank first name to a member with no preferred name", () => {
    expect(matchingListings({ ...ELI, preferred_name: null }, [listing({ first_name: " " })])).toEqual([]);
  });

  it("returns every match", () => {
    expect(matchingListings(ELI, [listing(), listing({ id: "l2", first_name: "Eli" })]).map((l) => l.id)).toEqual(["l1", "l2"]);
  });
});

describe("the question's text", () => {
  it("asks with the preferred name, else the first name", () => {
    expect(samePersonTitle(ELI)).toBe("Is this the same Eli?");
    expect(samePersonTitle({ ...ELI, preferred_name: null })).toBe("Is this the same Elijah?");
    expect(samePersonTitle({ ...ELI, preferred_name: " " })).toBe("Is this the same Elijah?");
  });

  it("names the one listing, as the household shows it", () => {
    expect(samePersonBody([listing({ preferred_name: "Lij" })], "The Okafor Family")).toBe(
      "Lij Okafor is already listed in the household named The Okafor Family without an account. If this is the same person, they show once, with the details on this profile. Nothing is deleted.",
    );
  });

  it("asks to choose when more than one matches", () => {
    expect(samePersonBody([listing(), listing()], "The Okafor Family")).toBe(
      "More than one person in the household named The Okafor Family has this name and no account. If one is the same person, choose them, and they show once, with the details on this profile. Nothing is deleted.",
    );
  });

  it("tells the choices apart by relationship and birthday", () => {
    expect(listingChoice(listing())).toBe("Elijah Okafor, Child");
    expect(listingChoice(listing({ relationship: "other", birth_month: 3, birth_day: 14 }))).toBe("Elijah Okafor, Other, March 14");
  });

  it("says the person is listed once", () => {
    expect(samePersonSaved("Elijah")).toBe("Profile saved. Elijah is listed once in the household.");
  });
});
