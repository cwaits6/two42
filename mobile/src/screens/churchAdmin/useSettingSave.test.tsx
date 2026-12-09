import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, Switch } from "react-native";

import type { WriteResult } from "@/data/backend";

import { useSettingSave, type ReadOrder } from "./useSettingSave";

const write = jest.fn<Promise<WriteResult>, [boolean]>();
const again = jest.fn();
let started = 1;

function Control({ initial, seq }: { initial: boolean; seq: number }) {
  const reads: ReadOrder = { seq, started: () => started, again };
  const { value, saving, save } = useSettingSave(initial, { reads, write, saved: () => "Saved.", action: "save it", onNotice: () => {} });
  return <Switch accessibilityLabel="Setting" value={value} disabled={saving} onValueChange={(next) => void save(next)} />;
}

const shown = () => screen.getByLabelText("Setting").props.value as boolean;

/** A write that finishes when told. */
function held() {
  let finish: (result: WriteResult) => void = () => {};
  write.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  return (result: WriteResult) => act(async () => finish(result));
}

beforeEach(() => {
  jest.clearAllMocks();
  started = 1;
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

describe("a church setting's save", () => {
  it("ignores a read that started before its write, however late it lands, and an undo still writes", async () => {
    const view = await render(<Control initial={false} seq={1} />);
    const finish = held();
    await fireEvent(screen.getByLabelText("Setting"), "valueChange", true);
    started = 2;
    await finish({ ok: true });
    expect(again).toHaveBeenCalledTimes(1);
    // Read 2 started before the write committed and lands after it finished.
    await view.rerender(<Control initial={false} seq={2} />);
    expect(shown()).toBe(true);
    write.mockResolvedValueOnce({ ok: true });
    await fireEvent(screen.getByLabelText("Setting"), "valueChange", false);
    expect(write).toHaveBeenLastCalledWith(false);
    expect(shown()).toBe(false);
  });

  it("shows another church admin's change from a read started after the write", async () => {
    const view = await render(<Control initial={false} seq={1} />);
    const finish = held();
    await fireEvent(screen.getByLabelText("Setting"), "valueChange", true);
    started = 2;
    await finish({ ok: true });
    started = 3;
    await view.rerender(<Control initial={false} seq={3} />);
    expect(shown()).toBe(false);
  });

  it("takes up a late read after a failed save", async () => {
    const view = await render(<Control initial={false} seq={1} />);
    const finish = held();
    await fireEvent(screen.getByLabelText("Setting"), "valueChange", true);
    started = 2;
    await finish({ ok: false, message: "Couldn't save it. Try again." });
    expect(Alert.alert).toHaveBeenCalledWith("Couldn't save it. Try again.");
    expect(again).not.toHaveBeenCalled();
    expect(shown()).toBe(false);
    await view.rerender(<Control initial={true} seq={2} />);
    expect(shown()).toBe(true);
  });

  it("holds a read that lands during the write until the write settles", async () => {
    const view = await render(<Control initial={false} seq={1} />);
    const finish = held();
    await fireEvent(screen.getByLabelText("Setting"), "valueChange", true);
    started = 2;
    await view.rerender(<Control initial={false} seq={2} />);
    expect(shown()).toBe(true);
    await fireEvent(screen.getByLabelText("Setting"), "valueChange", false);
    expect(write).toHaveBeenCalledTimes(1);
    await finish({ ok: true });
    expect(shown()).toBe(true);
  });
});
