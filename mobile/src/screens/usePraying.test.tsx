import { act, renderHook } from "@testing-library/react-native";
import { useState } from "react";
import { Alert } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { PrayerWallRow, Viewer } from "@/data/types";
import { backend } from "@/services";

import { usePraying } from "./usePraying";

jest.mock("@/services", () => ({ backend: { setPraying: jest.fn() } }));

const setPraying = jest.mocked(backend.setPraying);
const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const row = (id: string): PrayerWallRow => ({ id, i_am_praying: false, praying_count: 1 }) as PrayerWallRow;

function deferred() {
  let resolve!: (result: WriteResult) => void;
  const promise = new Promise<WriteResult>((r) => (resolve = r));
  return { promise, resolve };
}

describe("usePraying", () => {
  beforeEach(() => jest.spyOn(Alert, "alert").mockImplementation(() => {}));

  it("rolls back only the request whose save failed", async () => {
    const first = deferred();
    const second = deferred();
    setPraying.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = await renderHook(() => {
      const [rows, setRows] = useState([row("a"), row("b")]);
      return { rows, praying: usePraying(viewer, setRows) };
    });

    let a!: Promise<void>;
    let b!: Promise<void>;
    await act(async () => {
      a = result.current.praying.toggle(result.current.rows[0]);
      b = result.current.praying.toggle(result.current.rows[1]);
    });
    expect(result.current.praying.busy("a")).toBe(true);
    expect(result.current.praying.busy("b")).toBe(true);

    await act(async () => {
      second.resolve({ ok: true });
      await b;
    });
    expect(result.current.praying.busy("a")).toBe(true);
    expect(result.current.praying.busy("b")).toBe(false);

    await act(async () => {
      first.resolve({ ok: false, message: "Couldn't save" });
      await a;
    });
    expect(result.current.rows).toEqual([
      { id: "a", i_am_praying: false, praying_count: 1 },
      { id: "b", i_am_praying: true, praying_count: 2 },
    ]);
    expect(result.current.praying.busy("a")).toBe(false);
  });

  it.each([
    ["shows the save over a read that answered from before it", { ok: true }, { i_am_praying: true, praying_count: 2 }],
    ["leaves the count that read brought when the save fails", { ok: false, message: "Couldn't save" }, { i_am_praying: false, praying_count: 1 }],
  ] as [string, WriteResult, object][])("%s", async (_name, answer, shown) => {
    const save = deferred();
    setPraying.mockReturnValueOnce(save.promise);
    const { result } = await renderHook(() => {
      const [rows, setRows] = useState([row("a")]);
      return { rows, setRows, praying: usePraying(viewer, setRows) };
    });
    let saving!: Promise<void>;
    await act(async () => void (saving = result.current.praying.toggle(result.current.rows[0])));
    expect(result.current.rows[0]).toMatchObject({ i_am_praying: true, praying_count: 2 });
    await act(async () => result.current.setRows([row("a")]));
    await act(async () => {
      save.resolve(answer);
      await saving;
    });
    expect(result.current.rows[0]).toMatchObject(shown);
  });
});
