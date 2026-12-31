import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

let root: Root | null = null;

/** Renders and lets the first reads answer. */
export async function render(element: ReactElement): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await settle();
}

export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

export async function unmount(): Promise<void> {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
}

export const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === name);

export async function press(name: string): Promise<void> {
  const found = button(name);
  if (!found) throw new Error(`No button "${name}" in: ${document.body.textContent}`);
  await act(async () => found.click());
  await settle();
}

export const text = () => document.body.textContent ?? "";
export const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
