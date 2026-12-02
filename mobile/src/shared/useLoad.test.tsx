import { act, renderHook } from "@testing-library/react-native";

import { useLoad } from "./useLoad";

describe("useLoad", () => {
  it("keeps the new event when a write for the previous one finishes late", async () => {
    const hook = await renderHook(({ id }: { id: string }) => useLoad(async () => `read ${id}`, [id], "/test"), {
      initialProps: { id: "e1" },
    });
    await act(async () => {});
    expect(hook.result.current.state).toEqual({ status: "ready", data: "read e1" });

    const lateWrite = hook.result.current.setData;
    await hook.rerender({ id: "e2" });
    await act(async () => {});
    expect(hook.result.current.state).toEqual({ status: "ready", data: "read e2" });

    await act(async () => lateWrite("written e1"));
    expect(hook.result.current.state).toEqual({ status: "ready", data: "read e2" });
  });

  it("shows a write for the event on screen", async () => {
    const hook = await renderHook(() => useLoad(async () => "read", ["e1"], "/test"));
    await act(async () => {});
    await act(async () => hook.result.current.setData("written"));
    expect(hook.result.current.state).toEqual({ status: "ready", data: "written" });
  });
});
