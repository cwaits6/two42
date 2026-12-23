// Mounts RSVP controls in jsdom and stands in for the Supabase client their
// writes go through. Test code only.
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export type WriteResult = {
  data: unknown;
  error: { message: string; code?: string; details?: string } | null;
};

export type RsvpWrite = { fn: string; args: Record<string, unknown> };

export const writeFailed = (): WriteResult => ({
  data: null,
  error: { message: "permission denied for table rsvps" },
});
export const writeSaved = (): WriteResult => ({ data: null, error: null });

/** Records each `rpc()` call and answers it with `result()`. */
export function stubRsvpClient(result: () => WriteResult) {
  const writes: RsvpWrite[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      writes.push({ fn, args });
      return result();
    },
  };
  return { client, writes };
}

export type RsvpClientStub = ReturnType<typeof stubRsvpClient>;

const mounted: { root: Root; container: HTMLElement }[] = [];

export async function mountControl(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(element);
  });
  const buttons = () => Array.from(container.querySelectorAll("button"));
  const rows = () => buttons().filter((b) => b.getAttribute("role") === "checkbox");
  const fields = () => Array.from(container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"));
  const labelOf = (field: HTMLElement) => container.querySelector(`label[for="${field.id}"]`)?.textContent ?? "";
  return {
    /** Renders `next` in place, as a re-read of the page hands the control new props. */
    async rerender(next: ReactElement) {
      await act(async () => {
        root.render(next);
      });
    },
    /** The lines under the choice for every date. */
    everyDate: () => Array.from(container.querySelectorAll('[data-testid="every-date-summary"] p')).map((p) => p.textContent),
    /** The people offered, in order, and those of them who are chosen. */
    people: () => rows().map((b) => b.textContent?.trim()),
    chosen: () =>
      rows()
        .filter((b) => b.getAttribute("aria-checked") === "true")
        .map((b) => b.textContent?.trim()),
    summary: () => Array.from(container.querySelectorAll('[data-testid="household-summary"] p')).map((p) => p.textContent),
    /** The replies that cannot be picked. */
    off: () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('[role="group"] button'))
        .filter((b) => b.disabled)
        .map((b) => b.textContent?.trim()),
    /** The spots left and the reply-by line, then the lines on the waiting list. */
    facts: () => Array.from(container.querySelectorAll('[data-testid="spot-facts"] p')).map((p) => p.textContent),
    place: () => Array.from(container.querySelectorAll('[data-testid="answer-place"] p')).map((p) => p.textContent),
    /** The numbers the steppers show, in order. */
    numbers: () => Array.from(container.querySelectorAll("output")).map((o) => Number(o.textContent)),
    alerts: () => Array.from(container.querySelectorAll('[role="alert"]')).map((p) => p.textContent),
    /** What each text field holds, by its label. */
    fields: () => Object.fromEntries(fields().map((f) => [labelOf(f), f.value])),
    async type(label: string, value: string) {
      const field = fields().find((f) => labelOf(f) === label);
      if (!field) throw new Error(`No field labelled "${label}"`);
      const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(field, value);
      await act(async () => {
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    text: () => container.textContent ?? "",
    labels: () => buttons().map((b) => b.textContent?.trim()),
    checked: () =>
      buttons()
        .filter((b) => b.querySelector("svg"))
        .map((b) => b.textContent?.trim()),
    pressed: () =>
      buttons()
        .filter((b) => b.getAttribute("aria-pressed") === "true")
        .map((b) => b.textContent?.trim()),
    async click(label: string) {
      const button = buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
      if (!button) throw new Error(`No button labelled "${label}"`);
      await act(async () => {
        button.click();
      });
    },
  };
}

export async function unmountControls() {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
}
