import { act, renderHook } from "@testing-library/react-native";
import { useLayoutEffect } from "react";

import { ReadError } from "@/data/backend";

import { pageMemory } from "./pageMemory";
import { useKeptLoad } from "./useKeptLoad";

const mockFocusEffects = new Set<() => void>();
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void) => {
    const { useEffect } = jest.requireActual("react");
    useEffect(() => {
      effect();
      mockFocusEffects.add(effect);
      return () => void mockFocusEffects.delete(effect);
    }, [effect]);
  },
}));
const comeBack = () => act(async () => [...mockFocusEffects].forEach((effect) => effect()));

type Read = () => Promise<unknown>;
type Options = Parameters<typeof useKeptLoad<unknown>>[4];

/** Opens a page, and notes every state it puts on screen, and whether each had the spinner. */
async function open(read: Read, { id = "e1", ...options }: { id?: string } & NonNullable<Options> = {}) {
  const drawn: unknown[] = [];
  const spun: boolean[] = [];
  const hook = await renderHook(
    (props: { id: string }) => {
      const load = useKeptLoad("event", read, [props.id], "/test", options);
      useLayoutEffect(() => {
        drawn.push(load.state.status === "ready" ? load.state.data : load.state.status);
        spun.push(load.refreshing);
      });
      return load;
    },
    { initialProps: { id } },
  );
  return { ...hook, drawn, spun, now: () => hook.result.current };
}
const ready = (data: unknown) => ({ status: "ready", data });
const refusal = () => new ReadError("R1", { status: 403 });

/** A read answered by hand. */
function byHand() {
  const asked: { answer: (data: unknown) => void; fail: (error: unknown) => void }[] = [];
  const read = jest.fn(() => new Promise<unknown>((answer, fail) => asked.push({ answer, fail })));
  return { read, asked };
}

describe("opening a page again", () => {
  it("shows its last data in the first frame, then the new data, with no loading state between", async () => {
    const first = await open(async () => "old");
    expect(first.drawn[0]).toBe("loading");
    await first.unmount();

    const { read, asked } = byHand();
    const second = await open(read);
    expect(second.drawn).toEqual(["old"]);
    expect(second.now()).toMatchObject({ confirmed: false, refreshing: false, stale: null });
    await act(async () => asked[0].answer("new"));
    expect(second.now().state).toEqual(ready("new"));
    expect(second.now().confirmed).toBe(true);
    expect(new Set(second.drawn)).toEqual(new Set(["old", "new"]));
  });

  it("still loads another page of the same kind, and one another read keeps under its own name", async () => {
    await open(async () => "one");
    const { read } = byHand();
    expect((await open(read, { id: "e2" })).drawn[0]).toBe("loading");
    const other = await renderHook(() => useKeptLoad("eventChat", read, ["e1"], "/test"));
    expect(other.result.current.state).toEqual({ status: "loading" });
  });

  it("shows the kept copy at once when the deps change to a page opened before", async () => {
    const one = await open(async () => "two", { id: "e2" });
    await one.unmount();
    const { read, asked } = byHand();
    const page = await open(read);
    await act(async () => asked[0].answer("one"));
    await page.rerender({ id: "e2" });
    expect(page.now().state).toEqual(ready("two"));
    expect(page.now().confirmed).toBe(false);
    expect(page.drawn.slice(1)).not.toContain("loading");
  });

  it("draws nothing again when the read brings the same data, unless every read is asked for", async () => {
    const read = async () => ({ names: ["Ann"] });
    const page = await open(read);
    const before = page.now().state;
    await comeBack();
    expect(page.now().state).toBe(before);
    await page.unmount();
    const each = await open(read, { eachRead: true });
    const shown = each.now().state;
    await comeBack();
    expect(each.now().state).toEqual(shown);
    expect(each.now().state).not.toBe(shown);
  });

  it("asks anew for an answer of nothing", async () => {
    await (await open(async () => null)).unmount();
    expect((await open(byHand().read)).drawn[0]).toBe("loading");
  });

  it("keeps an answer of nothing for a part that asks for it, and takes up what has come since", async () => {
    await (await open(async () => null, { keepNone: true })).unmount();
    const { read, asked } = byHand();
    const page = await open(read, { keepNone: true });
    expect(page.drawn).toEqual([null]);
    await act(async () => asked[0].answer("chat"));
    expect(page.drawn).toEqual([null, "chat"]);
    await act(async () => page.now().updateData(() => null));
    await page.unmount();
    expect((await open(byHand().read, { keepNone: true })).drawn[0]).toBeNull();
  });
});

describe("coming back to a page", () => {
  it("reads again each time and shows a change made elsewhere, never with a spinner", async () => {
    let stored = 1;
    const read = jest.fn(async () => stored);
    const page = await open(read);
    expect(read).toHaveBeenCalledTimes(1);
    for (const next of [2, 3, 4]) {
      stored = next;
      await comeBack();
      expect(page.now().state).toEqual(ready(next));
    }
    expect(read).toHaveBeenCalledTimes(4);
    expect(page.spun).not.toContain(true);
    expect(page.drawn).toEqual(expect.not.arrayContaining(["failed"]));
    expect(page.drawn.lastIndexOf("loading")).toBe(page.drawn.findIndex((s) => s === 1) - 1);
  });

  it("shows the spinner for a pull only, and keeps it when a return takes over", async () => {
    const { read, asked } = byHand();
    const page = await open(read);
    await act(async () => asked[0].answer("a"));
    await act(async () => page.now().refresh());
    expect(page.now().refreshing).toBe(true);
    expect(page.spun).toContain(true);
    await comeBack();
    expect(page.now().refreshing).toBe(true);
    await act(async () => asked[2].answer("b"));
    expect(page.now().refreshing).toBe(false);
  });
});

describe("a background read that fails", () => {
  it("keeps the content, says it is stale, and clears that with the next read that lands", async () => {
    const read = jest.fn<Promise<unknown>, []>(async () => "kept");
    const page = await open(read);
    read.mockRejectedValueOnce(new ReadError("R1", { status: 500 }));
    await comeBack();
    expect(page.now()).toMatchObject({ state: ready("kept"), stale: "R1", confirmed: true });
    await comeBack();
    expect(page.now().stale).toBeNull();
    read.mockRejectedValueOnce(new Error("offline"));
    await page.unmount();
    const again = await open(read);
    expect(again.now()).toMatchObject({ state: ready("kept"), stale: "TESTREF1", confirmed: false });
  });

  it("takes the content away when the server refused it, also from the next opening", async () => {
    const read = jest.fn<Promise<unknown>, []>(async () => "kept");
    const page = await open(read);
    read.mockRejectedValue(refusal());
    await comeBack();
    expect(page.now().state).toEqual({ status: "failed", reference: "R1" });
    await page.unmount();
    expect((await open(byHand().read)).drawn[0]).toBe("loading");
  });

  it("shows an empty answer in place of what was there", async () => {
    const read = jest.fn<Promise<unknown>, []>(async () => ["Ann"]);
    const page = await open(read);
    read.mockResolvedValue([]);
    await comeBack();
    expect(page.now().state).toEqual(ready([]));
  });

  it("keeps a part that couldn't be read, but not over a clear", async () => {
    type Parts = { body: string; hosts: string | null };
    const merge = (shown: unknown, next: unknown) => ({ ...(next as Parts), hosts: (next as Parts).hosts ?? (shown as Parts).hosts });
    const read = jest.fn<Promise<unknown>, []>(async () => ({ body: "1", hosts: "Ann" }));
    const page = await open(read, { merge });
    read.mockResolvedValue({ body: "2", hosts: null });
    await comeBack();
    expect(page.now().state).toEqual(ready({ body: "2", hosts: "Ann" }));
    await act(async () => pageMemory.clear());
    await comeBack();
    expect(page.now().state).toEqual(ready({ body: "2", hosts: null }));
  });
});

describe("the memory", () => {
  it("is not filled by a read, or a write, that began before it was cleared", async () => {
    const { read, asked } = byHand();
    const page = await open(read);
    await act(async () => pageMemory.clear());
    await act(async () => asked[0].answer("theirs"));
    await act(async () => page.now().setData("written"));
    await act(async () => page.now().updateData(() => "changed"));
    expect(pageMemory.size()).toBe(0);
  });

  it("holds what a write changed, also when the page had closed by then", async () => {
    const read = jest.fn<Promise<unknown>, []>(async () => ["a"]);
    const page = await open(read);
    await act(async () => page.now().updateData((list) => [...(list as string[]), "b"]));
    const late = page.now().updateData;
    await page.unmount();
    late((list) => [...(list as string[]), "c"]);
    expect((await open(byHand().read)).drawn[0]).toEqual(["a", "b", "c"]);
  });

  it("drops the page on reload(), which loads as if it were new", async () => {
    const page = await open(async () => "a");
    await act(async () => page.now().reload());
    expect(page.drawn).toContain("loading");
    expect(page.now().state).toEqual(ready("a"));
  });
});

describe("a read that brings only some of its parts", () => {
  const whole = { title: "Supper", hosts: ["Ann"] };
  const partial = { title: "Dinner", hosts: [], unreadParts: ["hosts"] };

  it("keeps the part it names as shown, takes the rest, and hands `merge` the answer as it was read", async () => {
    const { read, asked } = byHand();
    const merge = jest.fn((_shown: unknown, next: unknown) => next);
    const page = await open(read, { merge });
    await act(async () => asked[0].answer(whole));
    await comeBack();
    await act(async () => asked[1].answer(partial));
    expect(page.now().state).toEqual(ready({ title: "Dinner", hosts: ["Ann"] }));
    expect(merge).toHaveBeenCalledWith(whole, { title: "Dinner", hosts: ["Ann"] }, partial);
    await page.unmount();
    expect((await open(byHand().read)).drawn[0]).toEqual({ title: "Dinner", hosts: ["Ann"] });
  });

  it("carries nothing over a clear, such as a block", async () => {
    const { read, asked } = byHand();
    const page = await open(read);
    await act(async () => asked[0].answer(whole));
    await act(async () => pageMemory.clear());
    await comeBack();
    await act(async () => asked[1].answer(partial));
    expect(page.now().state).toEqual(ready(partial));
  });
});

describe("readNow()", () => {
  it("answers with a read begun after it was asked for, not one on its way", async () => {
    const { read, asked } = byHand();
    const page = await open(read);
    const landed = jest.fn();
    await act(async () => void page.now().readNow().then(landed));
    await act(async () => asked[0].answer("before"));
    expect(landed).not.toHaveBeenCalled();
    await act(async () => asked[1].answer("after"));
    expect(landed).toHaveBeenCalledWith(true);
    expect(page.now().state).toEqual(ready("after"));
  });

  it("says a read failed, and answers when the page closes", async () => {
    const { read, asked } = byHand();
    const page = await open(read);
    await act(async () => asked[0].answer("kept"));
    const landed = jest.fn();
    await act(async () => void page.now().readNow().then(landed));
    await act(async () => asked[1].fail(new Error("offline")));
    expect(landed).toHaveBeenLastCalledWith(false);
    await act(async () => void page.now().readNow().then(landed));
    expect(page.now().stale).toBeNull();
    await page.unmount();
    await act(async () => {});
    expect(landed).toHaveBeenCalledTimes(2);
    expect(landed).toHaveBeenLastCalledWith(false);
  });
});
