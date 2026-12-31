// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, unmount } from "@/components/passkeys/rendered.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

/** A document loaded at `from`, that Next.js then moved to `to`. */
async function move(from: string, to: string) {
  const reload = vi.fn();
  vi.stubGlobal("location", { pathname: from, reload });
  vi.resetModules();
  const { PasskeyPageBoundary } = await import("./PasskeyPageBoundary");
  pathname = to;
  await render(createElement(PasskeyPageBoundary));
  return reload;
}

afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
});

describe("PasskeyPageBoundary", () => {
  it.each([
    ["/dashboard", "/login"],
    ["/login", "/dashboard"],
    ["/settings", "/settings/passkeys"],
    ["/settings/passkeys", "/settings"],
    ["/login", "/add-passkey"],
  ])("loads the page in full moving from %s to %s", async (from, to) => {
    expect(await move(from, to)).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["/dashboard", "/settings"],
    ["/login", "/login"],
    ["/settings/passkeys", "/settings/passkeys"],
  ])("leaves a move from %s to %s alone", async (from, to) => {
    expect(await move(from, to)).not.toHaveBeenCalled();
  });
});
