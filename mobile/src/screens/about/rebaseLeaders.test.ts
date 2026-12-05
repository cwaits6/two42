import type { LeaderEntry } from "@/shared/aboutChanges";

import { rebaseLeaders } from "./rebaseLeaders";

const entry = (profile_id: string, title = "", bio = ""): LeaderEntry => ({ profile_id, title, bio });
const ids = (list: LeaderEntry[]) => list.map((l) => l.profile_id);

describe("rebaseLeaders", () => {
  it("leaves out an entry another leader added, so the next Save does not remove it", () => {
    const base = [entry("a"), entry("d")];
    const draft = [entry("a"), entry("d", "Host")];
    const { saved, leaders } = rebaseLeaders(base, draft, [entry("a"), entry("d"), entry("c")], []);
    expect(ids(saved)).toEqual(["a", "d"]);
    expect(leaders).toEqual([entry("a"), entry("d", "Host")]);
  });

  it("keeps an entry edited here that another leader removed in the baseline, so it is not restored", () => {
    const base = [entry("a"), entry("d")];
    const { saved, leaders } = rebaseLeaders(base, [entry("a"), entry("d", "Host")], [entry("a")], []);
    expect(saved).toEqual([entry("a"), entry("d")]);
    expect(leaders).toEqual([entry("a"), entry("d", "Host")]);
  });

  it("follows another leader's removal of an entry not changed here", () => {
    const { saved, leaders } = rebaseLeaders([entry("a"), entry("d")], [entry("a"), entry("d")], [entry("a")], []);
    expect(saved).toEqual([entry("a")]);
    expect(leaders).toEqual([entry("a")]);
  });

  it("takes fields another leader changed and keeps the ones changed here", () => {
    const { saved, leaders } = rebaseLeaders(
      [entry("a", "Leader", "Old")],
      [entry("a", "Host", "Old")],
      [entry("a", "Leader", "New")],
      [],
    );
    expect(saved).toEqual([entry("a", "Leader", "New")]);
    expect(leaders).toEqual([entry("a", "Host", "New")]);
  });

  it("adds back someone this edit removed in the failed Save and then added again", () => {
    const base = [entry("a"), entry("b", "Host")];
    const { saved, leaders } = rebaseLeaders(base, [entry("a"), entry("b", "Host")], [entry("a")], ["b"]);
    expect(saved).toEqual([entry("a")]);
    expect(leaders).toEqual([entry("a"), entry("b", "Host")]);
  });

  it("keeps stored fields an addition that landed left blank", () => {
    const { saved, leaders } = rebaseLeaders([], [entry("b", "Host")], [entry("b", "Host", "Bio")], []);
    expect(saved).toEqual([entry("b", "Host", "Bio")]);
    expect(leaders).toEqual([entry("b", "Host", "Bio")]);
  });

  it("takes another leader's order when this edit did not reorder, and keeps a reorder made here", () => {
    const base = [entry("a"), entry("b")];
    const stored = [entry("b"), entry("a")];
    expect(ids(rebaseLeaders(base, [...base, entry("n")], stored, []).leaders)).toEqual(["b", "a", "n"]);
    expect(ids(rebaseLeaders(base, [entry("b"), entry("a")], [entry("a"), entry("b")], []).leaders)).toEqual(["b", "a"]);
  });
});
