// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { pagedTestClient } from "@/lib/supabase/pagedTestClient";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rpc = vi.fn(async (): Promise<{ error: { code: string } | null }> => ({ error: null }));
const fake = pagedTestClient({});
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ from: fake.client.from, rpc }) }));

const { useGroupRoster } = await import("./useGroupRoster");

it("sends the email and phone of a member without an account only from a form that showed them", async () => {
  let roster!: ReturnType<typeof useGroupRoster>;
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      createElement(() => {
        roster = useGroupRoster("g1");
        return null;
      }),
    ),
  );
  const draft = { firstName: " Ann ", lastName: "Lee", email: "", phone: "" };
  const name = { _group_id: "g1", _profile_id: "p1", _first_name: "Ann", _last_name: "Lee" };
  await roster.editWithoutAccount("p1", draft, { nameOnly: true });
  expect(rpc).toHaveBeenLastCalledWith("group_member_without_account_rename", name);
  await roster.editWithoutAccount("p1", draft);
  expect(rpc).toHaveBeenLastCalledWith("group_member_without_account_update", { ...name, _email: "", _phone: "" });
  await act(async () => root.unmount());
});

it("saves, clears and reports a refused Member since for the roster's own group", async () => {
  let roster!: ReturnType<typeof useGroupRoster>;
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      createElement(() => {
        roster = useGroupRoster("g1");
        return null;
      }),
    ),
  );
  const target = { _group_id: "g1", _profile_id: "p1" };
  expect(await roster.setMemberSince("p1", { year: 2015, month: 9, day: null })).toEqual({ ok: true });
  expect(rpc).toHaveBeenLastCalledWith("member_since_save", { ...target, _year: 2015, _month: 9, _day: undefined });
  expect(await roster.setMemberSince("p1", { year: 2015, month: 9, day: 4 })).toEqual({ ok: true });
  expect(rpc).toHaveBeenLastCalledWith("member_since_save", { ...target, _year: 2015, _month: 9, _day: 4 });
  await roster.setMemberSince("p1", null);
  expect(rpc).toHaveBeenLastCalledWith("member_since_save", { ...target, _year: undefined, _month: undefined, _day: undefined });

  rpc.mockResolvedValueOnce({ error: { code: "MS004" } });
  expect(await roster.setMemberSince("p1", { year: 2999, month: 1, day: null })).toEqual({
    ok: false,
    errors: { year: "Enter a date that isn't in the future." },
  });
  // Refused for who is asking: no field to mark, and never reported as saved.
  rpc.mockResolvedValueOnce({ error: { code: "42501" } });
  expect(await roster.setMemberSince("p1", null)).toEqual({ ok: false, errors: null });
  await act(async () => root.unmount());
});
