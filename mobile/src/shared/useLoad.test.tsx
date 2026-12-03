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

  it("keeps a write when a refresh that started before it lands after it", async () => {
    const reads: (() => void)[] = [];
    const stored: string[] = [];
    const read = () => {
      const snapshot = [...stored];
      return new Promise<string[]>((resolve) => reads.push(() => resolve(snapshot)));
    };
    const hook = await renderHook(() => useLoad(read, ["r1"], "/test"));
    await act(async () => reads[0]());
    expect(hook.result.current.state).toEqual({ status: "ready", data: [] });

    await act(async () => hook.result.current.refresh());
    stored.push("comment");
    await act(async () => hook.result.current.updateData((data) => [...data, "comment"]));
    await act(async () => reads[1]());
    expect(hook.result.current.state).toEqual({ status: "ready", data: ["comment"] });

    await act(async () => reads[2]());
    expect(hook.result.current.state).toEqual({ status: "ready", data: ["comment"] });
    expect(hook.result.current.refreshing).toBe(false);
  });
});
