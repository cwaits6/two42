import { bulkLabelState } from "@/shared/rosterFilter";

import { chosenIn, genderFrom, labelIndex } from "./labelSelection";

const member = (profileId: string) => ({ id: `m-${profileId}`, profileId, role: "member" as const });

describe("the people chosen on Label members", () => {
  it("leaves out someone who is no longer in the group", () => {
    expect([...chosenIn({ groupId: "g1", chosen: new Set(["a", "b"]) }, "g1", [member("b"), member("c")])]).toEqual(["b"]);
  });

  it("never carries over to another group", () => {
    const chosen = { groupId: "g1", chosen: new Set(["a"]) };
    expect(chosenIn(chosen, "g2", [member("a")]).size).toBe(0);
    expect(chosenIn(chosen, null, [member("a")]).size).toBe(0);
  });
});

it("tells a label everyone chosen has from one only some have", () => {
  const index = labelIndex({ a: ["l1", "l2"], b: ["l1"] });
  const states = ["l1", "l2", "l3"].map((label) => bulkLabelState(new Set(["a", "b"]), label, index));
  expect(states).toEqual(["all", "some", "none"]);
});

it("takes only the Directory's own gender choices from a link", () => {
  expect(["female", "male", "all", "x", undefined].map(genderFrom)).toEqual(["female", "male", "all", "all", "all"]);
});
