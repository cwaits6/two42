// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DUPLICATE_NOTICE,
  SAVE_EVERYONE_FAILED,
  SaveEveryoneMenu,
  contactsFilename,
  groupContactsPath,
} from "./SaveEveryoneMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GROUP = "11111111-1111-4111-8111-111111111111";
let root: Root;
let requests: string[];
let downloads: { href: string; name: string; type: string | undefined }[];
let reply: () => Promise<Response>;
const blobs = new Map<string, Blob>();

const fileReply = () =>
  Promise.resolve(
    new Response("BEGIN:VCARD\r\nEND:VCARD\r\n", {
      status: 200,
      headers: { "Content-Disposition": 'attachment; filename="Young-Couples-contacts.vcf"' },
    }),
  );

beforeEach(async () => {
  requests = [];
  downloads = [];
  blobs.clear();
  reply = fileReply;
  vi.stubGlobal("fetch", (url: string) => {
    requests.push(url);
    return reply();
  });
  let made = 0;
  URL.createObjectURL = (blob: Blob) => {
    const href = `blob:file-${++made}`;
    blobs.set(href, blob);
    return href;
  };
  URL.revokeObjectURL = () => undefined;
  // jsdom can't download; record each link the page clicks instead.
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    const href = this.getAttribute("href") ?? "";
    downloads.push({ href, name: this.download, type: blobs.get(href)?.type });
  });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(SaveEveryoneMenu, { groupId: GROUP })));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
  it("offers Print after Save everyone, as a link to the group's print screen", async () => {
    await act(async () => button("More").click());
    const items = Array.from(document.querySelectorAll("[role=menuitem]"));
    expect(items.map((el) => el.textContent)).toEqual(["Save everyone to my contacts", "Print"]);
    expect(items[1].getAttribute("href")).toBe(`/g/${GROUP}/print`);
    expect(requests).toEqual([]);
  });

  it("shows the duplicate notice before any file is made", async () => {
    await openNotice();
    expect(document.body.textContent).toContain(DUPLICATE_NOTICE);
    expect(requests).toEqual([]);
  });

  it("makes no file when the member cancels", async () => {
    await openNotice();
    await act(async () => button("Cancel").click());
    expect(requests).toEqual([]);
    expect(downloads).toEqual([]);
  });

  it("downloads the group's file, named as the route names it, once the member goes on", async () => {
    await openNotice();
    await act(async () => button("Save contacts").click());
    expect(requests).toEqual([`/api/groups/${GROUP}/contacts`]);
    expect(requests[0]).toBe(groupContactsPath(GROUP));
    expect(downloads).toEqual([{ href: "blob:file-1", name: "Young-Couples-contacts.vcf", type: "text/vcard" }]);
    expect(document.body.textContent).not.toContain(DUPLICATE_NOTICE);
  });

  it("stays on the directory with a message when the file can't be made, and saves on a retry", async () => {
    reply = () => Promise.resolve(new Response("Couldn't make the contact file", { status: 500 }));
    await openNotice();
    await act(async () => button("Save contacts").click());
    expect(downloads).toEqual([]);
    expect(document.querySelector("[role=alert]")?.textContent).toBe(SAVE_EVERYONE_FAILED);

    reply = fileReply;
    await act(async () => button("Save contacts").click());
    expect(downloads).toHaveLength(1);
    expect(document.body.textContent).not.toContain(SAVE_EVERYONE_FAILED);
  });

  it("shows the same message when the request never gets an answer", async () => {
    reply = () => Promise.reject(new TypeError("Failed to fetch"));
    await openNotice();
    await act(async () => button("Save contacts").click());
    expect(downloads).toEqual([]);
    expect(document.querySelector("[role=alert]")?.textContent).toBe(SAVE_EVERYONE_FAILED);
  });

  it("names the file plainly when the route gives no name", () => {
    expect(contactsFilename(null)).toBe("contacts.vcf");
    expect(contactsFilename("attachment")).toBe("contacts.vcf");
    expect(contactsFilename('attachment; filename="Group-contacts.vcf"')).toBe("Group-contacts.vcf");
  });
});
