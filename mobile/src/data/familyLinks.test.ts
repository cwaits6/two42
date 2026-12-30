import { ReadError } from "./backend";
import { createSupabaseFamily } from "./familyLinks";
import { failed, ok, pagingClient, type Result, type Statement } from "./recordingClient";

function family(answer: (statement: Statement) => Result) {
  const { client, statements } = pagingClient(answer);
  return { family: createSupabaseFamily(client), statements };
}

describe("family links through the server's functions", () => {
  it("reads every visible link, past the first page", async () => {
    const links = Array.from({ length: 1200 }, (_, i) => ({ parent_id: `p${i}`, child_id: `c${i}` }));
    const { family: f, statements } = family(() => ok(links));
    expect(await f.visibleFamilyLinks()).toHaveLength(1200);
    expect(new Set(statements.map((s) => s.table))).toEqual(new Set(["visible_family_links"]));
  });

  it("asks as the member, with the person and what they are", async () => {
    const { family: f, statements } = family(() => ok(null));
    expect(await f.askFamily("p1", "parent")).toEqual({ ok: true });
    expect(await f.addMemberFamily("m1", "p1", "child")).toEqual({ ok: true });
    expect(await f.cancelFamily("r1")).toEqual({ ok: true });
    expect(await f.removeFamily("l1")).toEqual({ ok: true });
    expect(statements.map((s) => [s.table, s.values])).toEqual([
      ["family_link_ask", { _person_id: "p1", _asked_is: "parent" }],
      ["admin_family_link_add", { _profile_id: "m1", _person_id: "p1", _asked_is: "child" }],
      ["family_link_cancel", { _request_id: "r1" }],
      ["family_link_remove", { _link_id: "l1" }],
    ]);
  });

  it("carries the server's reason for a refusal", async () => {
    const { family: f } = family(() => failed("FL004"));
    expect(await f.askFamily("p1", "parent")).toEqual({ ok: false, code: "FL004" });
  });

  it("says when a request was no longer there to answer", async () => {
    const { family: f } = family((s) => ok(s.table === "family_link_accept"));
    expect(await f.acceptFamily("r1")).toEqual({ ok: true });
    expect(await f.declineFamily("r1")).toEqual({ ok: false, gone: true });
    const broken = family(() => failed("XX000"));
    expect(await broken.family.acceptFamily("r1")).toEqual({ ok: false, code: "XX000" });
  });

  it("throws a read error for every read that fails", async () => {
    const { family: f } = family(() => failed());
    for (const read of [
      () => f.visibleFamilyLinks(),
      () => f.myFamily(),
      () => f.searchFamily("ruth"),
      () => f.suggestFamily(),
      () => f.memberFamily("m1"),
      () => f.searchMemberFamily("m1", "ruth"),
    ]) {
      await expect(read()).rejects.toBeInstanceOf(ReadError);
    }
  });
});
