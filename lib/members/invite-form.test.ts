import { describe, expect, it } from "vitest";
import { validateInvitePerson } from "@/lib/members/invite-form";

describe("validateInvitePerson", () => {
  it("capitalizes the names and lowercases the email", () => {
    const { input, errors } = validateInvitePerson({
      email: " Name@Example.COM ",
      firstName: "john",
      lastName: "MCDONALD",
    });
    expect(errors).toEqual({});
    expect(input).toMatchObject({
      email: "name@example.com",
      firstName: "John",
      lastName: "McDonald",
    });
  });

  it("takes a relationship only with a household, and none from an app that doesn't ask", () => {
    const base = { email: "ana@example.com", firstName: "Ana", lastName: "Okafor" };
    const householdId = "6f1c2b9e-3a4d-4c5e-8f60-718293a4b5c6";
    const of = (body: object) => {
      const { input, errors } = validateInvitePerson({ ...base, ...body });
      return [input.relationship, errors.relationship];
    };
    expect(of({ householdId, relationship: "child" })).toEqual(["child", undefined]);
    expect(of({ householdId })).toEqual([null, undefined]);
    expect(of({ householdId: "", relationship: "" })).toEqual([null, undefined]);
    expect(of({ relationship: "child" })).toEqual([null, undefined]);
    expect(of({ householdId, relationship: "" })).toEqual([null, "Choose their relationship."]);
    expect(of({ householdId, relationship: "primary" })).toEqual([null, "Choose their relationship."]);
  });

  it("reports an empty or over-long name on its field", () => {
    const { errors } = validateInvitePerson({
      email: "ana@example.com",
      firstName: "   ",
      lastName: "x".repeat(101),
    });
    expect(errors).toEqual({
      firstName: "Enter a first name.",
      lastName: "Use 100 characters or fewer.",
    });
  });
});
