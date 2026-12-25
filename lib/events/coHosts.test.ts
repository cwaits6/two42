import { describe, expect, it } from "vitest";
import {
  addLabel,
  CO_HOST_LIMIT,
  coHostChoices,
  eventRootId,
  foundMembers,
  moreMembers,
  NO_MATCHES,
  NO_OTHER_MEMBERS,
  orderedHosts,
  removeLabel,
  type HostPerson,
} from "./coHosts";

const person = (id: string, first: string, last: string, preferred: string | null = null): HostPerson => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: preferred,
  suffix: null,
  avatar_url: null,
});
const ten = Array.from({ length: 10 }, (_, i) => person(`p${i}`, `Person${i}`, "Seedly"));

describe("coHostChoices", () => {
  it("lists the first seven members and counts the rest", () => {
    const choices = coHostChoices(ten, [], "");
    expect(choices.rows.map((p) => p.id)).toEqual(ten.slice(0, CO_HOST_LIMIT).map((p) => p.id));
    expect(choices.rows).toHaveLength(7);
    expect(choices.more).toBe(3);
    expect(choices.found).toBeNull();
    expect(moreMembers(choices.more)).toBe("3 more. Search to find anyone in the group.");
  });

  it("counts no more when exactly seven are left", () => {
    expect(coHostChoices(ten, ["p0", "p1", "p2"], " ")).toMatchObject({ more: 0, found: null, empty: null });
  });

  it("leaves out everyone who already hosts, with and without a search", () => {
    expect(coHostChoices(ten, ["p0"], "").rows.map((p) => p.id)).not.toContain("p0");
    expect(coHostChoices(ten, ["p0"], "person0").empty).toBe(NO_MATCHES);
  });

  it("shows every match of a search, past seven, and how many", () => {
    const choices = coHostChoices(ten, ["p9"], "seedly");
    expect(choices.rows).toHaveLength(9);
    expect(choices.more).toBe(0);
    expect(foundMembers(choices.found!)).toBe("9 found");
  });

  it("matches a full name by first name or by preferred name", () => {
    const people = [person("bob", "Robert", "Smith", "Bob"), person("ann", "Ann", "Smith")];
    for (const query of ["bob smith", "ROBERT SMITH", "bob"]) {
      expect(coHostChoices(people, [], query).rows.map((p) => p.id)).toEqual(["bob"]);
    }
  });

  it("tells a group with no one left from a search with no match", () => {
    expect(coHostChoices(ten.slice(0, 1), ["p0"], "x").empty).toBe(NO_OTHER_MEMBERS);
    expect(coHostChoices(ten, [], "zzz")).toEqual({ rows: [], more: 0, found: null, empty: NO_MATCHES });
  });
});

describe("orderedHosts", () => {
  const host = (p: HostPerson) => ({ id: p.id, person: p });

  it("puts the maker first and names no one twice", () => {
    const hosts = { maker: host(ten[2]), makerShown: true, coHosts: [host(ten[1]), host(ten[2]), host(ten[0])] };
    expect(orderedHosts(hosts).map((p) => p.id)).toEqual(["p2", "p1", "p0"]);
  });

  it("names the maker alone when there is no co-host", () => {
    expect(orderedHosts({ maker: host(ten[2]), makerShown: true, coHosts: [] }).map((p) => p.id)).toEqual(["p2"]);
  });

  it("leaves out a maker who chose not to show, and keeps the co-hosts in their order", () => {
    const hosts = { maker: host(ten[2]), makerShown: false, coHosts: [host(ten[1]), host(ten[0])] };
    expect(orderedHosts(hosts).map((p) => p.id)).toEqual(["p1", "p0"]);
    expect(orderedHosts({ ...hosts, coHosts: [host(ten[1])] }).map((p) => p.id)).toEqual(["p1"]);
  });

  it("leaves out a maker who chose not to show and is also listed as a co-host", () => {
    const hosts = { maker: host(ten[2]), makerShown: false, coHosts: [host(ten[2]), host(ten[0])] };
    expect(orderedHosts(hosts).map((p) => p.id)).toEqual(["p0"]);
  });

  it("names no one when the maker chose not to show and there is no co-host", () => {
    expect(orderedHosts({ maker: host(ten[2]), makerShown: false, coHosts: [] })).toEqual([]);
  });

  it("leaves out anyone the viewer can't read", () => {
    const hosts = { maker: { id: "hidden", person: null }, makerShown: true, coHosts: [host(ten[1])] };
    expect(orderedHosts(hosts).map((p) => p.id)).toEqual(["p1"]);
  });

  it("is empty with no maker and no co-host", () => {
    expect(orderedHosts({ maker: null, makerShown: true, coHosts: [] })).toEqual([]);
  });
});

it("keeps hosts on the series of a date", () => {
  expect(eventRootId({ id: "date", series_id: "series" })).toBe("series");
  expect(eventRootId({ id: "once", series_id: null })).toBe("once");
});

it("labels the row and the x by name, and still names a person it can't read", () => {
  expect(addLabel(ten[0])).toBe("Add Person0 Seedly");
  expect(removeLabel(ten[0])).toBe("Remove Person0 Seedly");
  expect(removeLabel(null)).toBe("Remove (unnamed)");
});
