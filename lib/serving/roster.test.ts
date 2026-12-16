import { describe, expect, it } from "vitest";
import { leadLine, peopleCount } from "./roster";

const m = (first_name: string, is_leader = false) => ({ first_name, last_name: "Ruiz", preferred_name: null, is_leader });

describe("peopleCount", () => {
  it("counts one person and many people", () => {
    expect(peopleCount(1)).toBe("1 person");
    expect(peopleCount(12)).toBe("12 people");
  });
});

describe("leadLine", () => {
  it("names the team lead", () => {
    expect(leadLine([m("Ana", true), m("Ben")])).toBe("Team lead: Ana Ruiz");
  });

  it("names the first of several and counts the rest", () => {
    expect(leadLine([m("Ana", true), m("Ben", true), m("Cal", true)])).toBe("Team leads: Ana Ruiz and 2 more");
  });

  it("is nothing for a team with no lead", () => {
    expect(leadLine([m("Ben")])).toBeNull();
  });
});
