// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { pagedTestClient } from "@/lib/supabase/pagedTestClient";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rpc = vi.fn(async () => ({ error: null }));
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
