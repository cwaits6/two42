import { describe, expect, it } from "vitest";
import { listingRelationship } from "./listingRelationship";

describe("listingRelationship", () => {
  it.each(["spouse", "child", "parent", "sibling", "other"])("keeps %s", (relationship) => {
    expect(listingRelationship({ relationship })).toBe(relationship);
  });

  it("is Other for a Primary listing and for no listing", () => {
    expect(listingRelationship({ relationship: "primary" })).toBe("other");
    expect(listingRelationship(null)).toBe("other");
  });
});
