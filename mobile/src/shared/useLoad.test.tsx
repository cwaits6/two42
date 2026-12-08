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

  it("reads again each time a refresh kept from the first render is called", async () => {
    let reads = 0;
    const hook = await renderHook(() => useLoad(async () => ++reads, ["r1"], "/test"));
    await act(async () => {});
    const held = hook.result.current.refresh;

    for (const expected of [2, 3, 4]) {
      await act(async () => held());
      expect(hook.result.current.state).toEqual({ status: "ready", data: expected });
    }
    expect(hook.result.current.refreshing).toBe(false);
  });

  it("reads again each time a reload kept from the first render is called", async () => {
    let reads = 0;
    const hook = await renderHook(() => useLoad(async () => ++reads, ["r1"], "/test"));
    await act(async () => {});
    const held = hook.result.current.reload;

    for (const expected of [2, 3, 4]) {
      await act(async () => held());
      expect(hook.result.current.state).toEqual({ status: "ready", data: expected });
    }
  });

  it("reads the new deps when a refresh kept from before they changed is called", async () => {
    const seen: string[] = [];
    const hook = await renderHook(
      ({ id }: { id: string }) =>
        useLoad(
          async () => {
            seen.push(id);
            return id;
          },
          [id],
          "/test",
        ),
      { initialProps: { id: "e1" } },
    );
    await act(async () => {});
    const held = hook.result.current.refresh;
    await hook.rerender({ id: "e2" });
    await act(async () => {});

    await act(async () => held());
    expect(seen).toEqual(["e1", "e2", "e2"]);
    expect(hook.result.current.state).toEqual({ status: "ready", data: "e2" });
  });

  it("keeps refresh and reload the same across renders", async () => {
    const hook = await renderHook(() => useLoad(async () => "read", ["r1"], "/test"));
    const { refresh, reload } = hook.result.current;
    await act(async () => {});
    await act(async () => hook.result.current.refresh());
    expect(hook.result.current.refresh).toBe(refresh);
    expect(hook.result.current.reload).toBe(reload);
  });
});
