import { describe, expect, it } from "vitest";
import { appleRelationLabel, contactRelatedNames, relationLabel } from "@/lib/directory/contactDetails";

describe("relationLabel", () => {
  // Saved person, other person, then the label for a woman, a man and no gender.
  const table: [string, string, string, string, string][] = [
    ["primary", "spouse", "wife", "husband", "spouse"],
    ["spouse", "primary", "wife", "husband", "spouse"],
    ["primary", "child", "daughter", "son", "child"],
    ["spouse", "child", "daughter", "son", "child"],
    ["primary", "parent", "mother", "father", "parent"],
    ["spouse", "parent", "mother-in-law", "father-in-law", "parent-in-law"],
    ["primary", "sibling", "sister", "brother", "sibling"],
    ["spouse", "sibling", "sister-in-law", "brother-in-law", "sibling-in-law"],
    ["child", "primary", "mother", "father", "parent"],
    ["child", "spouse", "mother", "father", "parent"],
    ["child", "child", "sister", "brother", "sibling"],
    ["child", "parent", "grandmother", "grandfather", "grandparent"],
    ["child", "sibling", "aunt", "uncle", "aunt or uncle"],
    ["parent", "primary", "daughter", "son", "child"],
    ["parent", "spouse", "daughter-in-law", "son-in-law", "child-in-law"],
    ["parent", "child", "granddaughter", "grandson", "grandchild"],
    ["sibling", "primary", "sister", "brother", "sibling"],
    ["sibling", "spouse", "sister-in-law", "brother-in-law", "sibling-in-law"],
    ["sibling", "child", "niece", "nephew", "niece or nephew"],
  ];

  it.each(table)("labels a %s's %s by the other person's gender", (saved, other, female, male, unknown) => {
    expect(relationLabel(saved, other, "female")).toBe(female);
    expect(relationLabel(saved, other, "male")).toBe(male);
    expect(relationLabel(saved, other, null)).toBe(unknown);
  });

  it("has no label for anyone marked other, or a pair the household can't place", () => {
    for (const relationship of ["primary", "spouse", "child", "parent", "sibling", "other"]) {
      expect(relationLabel("other", relationship, "female")).toBeNull();
      expect(relationLabel(relationship, "other", "female")).toBeNull();
    }
    expect(relationLabel("parent", "parent", "male")).toBeNull();
    expect(relationLabel("parent", "sibling", "male")).toBeNull();
    expect(relationLabel("sibling", "sibling", "male")).toBeNull();
    expect(relationLabel("sibling", "parent", "male")).toBeNull();
    expect(relationLabel("primary", "primary", "male")).toBeNull();
    expect(relationLabel(null, "child", "male")).toBeNull();
  });
});

describe("appleRelationLabel", () => {
  it("names Apple's own label, and none for a label Apple lacks", () => {
    expect(appleRelationLabel("wife")).toBe("wife");
    expect(appleRelationLabel("mother-in-law")).toBe("motherInLaw");
    expect(appleRelationLabel("child-in-law")).toBe("childInLaw");
    expect(appleRelationLabel("aunt or uncle")).toBeNull();
    expect(appleRelationLabel("niece or nephew")).toBeNull();
  });
});

describe("contactRelatedNames", () => {
  const person = (id: string, first_name: string, relationship: string) => ({
    id,
    first_name,
    last_name: "Mockingham",
    preferred_name: null,
    relationship,
  });
  const household = {
    members: [person("p1", "Henry", "primary"), person("p2", "Harriet", "spouse"), person("p3", "Grown", "child")],
    family_members_list: [
      { ...person("f1", "Grown", "child"), claimed_profile_id: "p3" },
      { ...person("f2", "Jack", "child"), claimed_profile_id: null },
      { ...person("f3", "Pat", "other"), claimed_profile_id: null },
    ],
  };
  const genders: Record<string, "male" | "female"> = { p2: "female", p3: "female" };
  const names = (saved: { id: string; relationship: string }) =>
    contactRelatedNames(saved, household, (id) => genders[id] ?? null, (p) => `${p.first_name} ${p.last_name}`);

  it("lists everyone else the household entry shows, labelled from the saved person's side", () => {
    expect(names(household.members[0])).toEqual([
      { name: "Harriet Mockingham", label: "wife" },
      { name: "Grown Mockingham", label: "daughter" },
      { name: "Jack Mockingham", label: "child" },
    ]);
    expect(names(household.members[2])).toEqual([
      { name: "Henry Mockingham", label: "parent" },
      { name: "Harriet Mockingham", label: "mother" },
      { name: "Jack Mockingham", label: "sibling" },
    ]);
  });

  it("lists nobody without a household", () => {
    expect(contactRelatedNames(household.members[0], null, () => null, () => "")).toEqual([]);
  });
});
