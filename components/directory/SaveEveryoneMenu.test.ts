// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DUPLICATE_NOTICE, SaveEveryoneMenu, groupContactsPath } from "./SaveEveryoneMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GROUP = "11111111-1111-4111-8111-111111111111";
let root: Root;
let downloads: string[];

beforeEach(async () => {
  downloads = [];
  // jsdom can't navigate; record where the page would go instead.
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      ...window.location,
      set href(value: string) {
        downloads.push(value);
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(SaveEveryoneMenu, { groupId: GROUP })));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const button = (label: string) => {
  const match = Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent === label || b.getAttribute("aria-label") === label,
  );
  if (!match) throw new Error(`No button labelled "${label}"`);
  return match;
};

async function openNotice() {
  await act(async () => button("More").click());
  const item = Array.from(document.querySelectorAll("[role=menuitem]")).find((el) =>
    el.textContent?.includes("Save everyone to my contacts"),
  ) as HTMLElement | undefined;
  expect(item).toBeDefined();
  await act(async () => item!.click());
}

describe("SaveEveryoneMenu", () => {
  it("shows the duplicate notice before any file is made", async () => {
    await openNotice();
    expect(document.body.textContent).toContain(DUPLICATE_NOTICE);
    expect(downloads).toEqual([]);
  });

  it("makes no file when the member cancels", async () => {
    await openNotice();
    await act(async () => button("Cancel").click());
    expect(downloads).toEqual([]);
  });

  it("downloads the group's file once the member goes on", async () => {
    await openNotice();
    await act(async () => button("Save contacts").click());
    expect(downloads).toEqual([groupContactsPath(GROUP)]);
    expect(downloads[0]).toBe(`/api/groups/${GROUP}/contacts`);
  });
});
