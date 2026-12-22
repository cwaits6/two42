// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Stepper } from "./stepper";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("steps by one, stays at its ends, and answers a press at the top", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onChange = vi.fn();
  const onLimit = vi.fn();
  const show = (value: number) =>
    act(async () => root.render(createElement(Stepper, { label: "Adults", value, onChange, min: 0, max: 2, onLimit })));
  const press = (label: string) =>
    act(async () => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());

  await show(1);
  await press("Increase Adults");
  await press("Decrease Adults");
  expect(onChange.mock.calls).toEqual([[2], [0]]);

  onChange.mockReset();
  await show(0);
  await press("Decrease Adults");
  await show(2);
  await press("Increase Adults");
  expect(onChange).not.toHaveBeenCalled();
  expect(onLimit).toHaveBeenCalledOnce();
  const top = container.querySelector<HTMLButtonElement>('[aria-label="Increase Adults"]')!;
  expect(top.getAttribute("aria-disabled")).toBe("true");
  expect(top.disabled).toBe(false);
  await act(async () => root.unmount());
});
