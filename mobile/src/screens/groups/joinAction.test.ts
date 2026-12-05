import { readdirSync, readFileSync } from "fs";
import { pathToFileURL } from "url";

import { leaderActions, visibleCandidates } from "@/screens/about/aboutLists";
import type { JoinRowState } from "@/shared/joining";

import { formKind, matchingLeaders } from "./formRules";
import { joinAction, joinActionText, joinedMessage } from "./joinAction";

describe("joinAction", () => {
  it.each<[JoinRowState, string]>([
    ["leads", "You lead this group"],
    ["member", "You are a member"],
    ["private", "Private · invite only"],
    ["requested", "Request sent"],
  ])("shows a %s row its standing, with no button", (state, text) => {
    expect(joinAction(state)).toEqual({ kind: "standing", text });
    expect(joinActionText(state)).toBe(text);
  });

  it("offers Join for an open group and Request to join for one that asks for approval", () => {
    expect(joinAction("join")).toEqual({ kind: "button", label: "Join", primary: true });
    expect(joinAction("request")).toEqual({ kind: "button", label: "Request to join", primary: false });
  });

  it("says which of the two happened", () => {
    expect(joinedMessage("joined", "Group D")).toBe("You joined Group D.");
    expect(joinedMessage("requested", "Group C")).toBe("Request sent.");
  });
});

describe("the Add or Request a group form", () => {
  it("reads anything but create as a request", () => {
    expect(formKind("create")).toBe("create");
    expect(formKind("request")).toBe("request");
    expect(formKind(undefined)).toBe("request");
    expect(formKind(["create"])).toBe("request");
  });

  it("lists no leader until something is typed, then those whose name holds every word", () => {
    const people = [{ name: "Ava Sampleton" }, { name: "Noah Sampleton" }, { name: "Mia Fakeworth" }];
    expect(matchingLeaders(people, "  ")).toEqual([]);
    expect(matchingLeaders(people, "sample")).toEqual([people[0], people[1]]);
    expect(matchingLeaders(people, "noah sam")).toEqual([people[1]]);
    expect(matchingLeaders(people, "zed")).toEqual([]);
  });
});

describe("Edit About's lists", () => {
  const labels = (index: number, count: number) => leaderActions(index, count).map((action) => action.label);

  it("offers a move only where there is somewhere to move", () => {
    expect(labels(0, 1)).toEqual(["Edit", "Remove from page"]);
    expect(labels(0, 3)).toEqual(["Edit", "Move down", "Remove from page"]);
    expect(labels(1, 3)).toEqual(["Edit", "Move up", "Move down", "Remove from page"]);
    expect(labels(2, 3)).toEqual(["Edit", "Move up", "Remove from page"]);
  });

  it("offers the group's members who are not listed yet, narrowed by the search", () => {
    const person = (id: string, first: string, last: string, preferred: string | null = null) => ({
      id,
      first_name: first,
      last_name: last,
      preferred_name: preferred,
      title: null,
      suffix: null,
      avatar_url: null,
    });
    const people = [person("a", "Ava", "Sampleton"), person("b", "Robert", "Fakeworth", "Bob"), person("c", "Mia", "Fakeworth")];
    expect(visibleCandidates(people, ["a"], "").map((p) => p.id)).toEqual(["b", "c"]);
    expect(visibleCandidates(people, [], "FAKE").map((p) => p.id)).toEqual(["b", "c"]);
    expect(visibleCandidates(people, [], "bob").map((p) => p.id)).toEqual(["b"]);
    expect(visibleCandidates(people, ["b"], "bob")).toEqual([]);
    expect(visibleCandidates(people, [], "bob fakeworth").map((p) => p.id)).toEqual(["b"]);
    expect(visibleCandidates(people, [], "robert fakeworth").map((p) => p.id)).toEqual(["b"]);
  });
});

describe("groups and About in the app", () => {
  const SRC = new URL("../../", pathToFileURL(`${__dirname}/`));
  const sources = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
    (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path),
  );

  it("opens no Find a group, join, group request or About page on the web", () => {
    const onTheWeb = /openWeb\([^)]*(find-a-group|\/about)/;
    expect(sources.length).toBeGreaterThan(50);
    expect(sources.filter((path) => onTheWeb.test(readFileSync(new URL(path, SRC), "utf8")))).toEqual([]);
  });

  it("never calls the web's About save route, which drops the app's token", () => {
    expect(sources.filter((path) => /about\/save/.test(readFileSync(new URL(path, SRC), "utf8")))).toEqual([]);
  });
});
