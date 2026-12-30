import { logWarn } from "@/log";

import { createMessageShare, shareKeyName, type ShareFolder, type ShareKeychain } from "./messageShare";

jest.mock("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1, setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("@/log", () => ({ logWarn: jest.fn() }));

const PERSON = "b0000000-0000-0000-0000-000000000001";
const GROUP = "group.app.two42.mobile";

function fakes(opts: { group?: string | null; root?: string | null } = {}) {
  const files = new Map<string, string>();
  const keys = new Map<string, string>();
  const folder: ShareFolder = {
    appGroup: () => (opts.group === undefined ? GROUP : opts.group),
    sharedRoot: () => (opts.root === undefined ? "/group/messages" : opts.root),
    sharedWrite: jest.fn(async (file: string, text: string) => void files.set(file, text)),
    sharedRemove: jest.fn(async (path: string) => void files.delete(path)),
  };
  const keychain: ShareKeychain = {
    set: jest.fn(async (name: string, value: string, group: string) => void keys.set(`${group}/${name}`, value)),
    remove: jest.fn(async (name: string, group: string) => void keys.delete(`${group}/${name}`)),
  };
  return { folder, keychain, files, keys };
}

describe("the details a pushed message is opened with", () => {
  it("is nothing in a build without the extension's app group", () => {
    expect(createMessageShare(null)).toBeNull();
    expect(createMessageShare(fakes({ group: null }).folder)).toBeNull();
    expect(createMessageShare(fakes({ root: null }).folder)).toBeNull();
    expect(createMessageShare({ sharedWrite: jest.fn(), sharedRemove: jest.fn() })).toBeNull();
  });

  it("names who is signed in and keeps their store key in the shared keychain group", async () => {
    const { folder, keychain, files, keys } = fakes();
    await createMessageShare(folder, keychain)!.open(PERSON, new Uint8Array([1, 2, 3]));
    expect(keys.get(`${GROUP}/${shareKeyName(PERSON)}`)).toBe("AQID");
    expect(JSON.parse(files.get("current.json")!)).toEqual({ v: 1, profileId: PERSON });
  });

  it("writes each conversation's group and title and its people's names, once while they don't change", async () => {
    const { folder, keychain, files } = fakes();
    const share = createMessageShare(folder, keychain)!;
    const conversations = [{ id: "c1", kind: "direct" as const, group: "\\x6331", title: "Ann Lee" }];
    await share.names(PERSON, conversations, { ann: "Ann Lee" });
    await share.names(PERSON, conversations, { ann: "Ann Lee" });
    expect(folder.sharedWrite).toHaveBeenCalledTimes(1);
    expect(JSON.parse(files.get(`${PERSON}/push.json`)!)).toEqual({
      v: 1,
      conversations: { c1: { kind: "direct", group: "\\x6331", title: "Ann Lee" } },
      people: { ann: "Ann Lee" },
    });
  });

  it("after a restart, keeps the person signed in while forgetting someone else's key", async () => {
    const { folder, keychain, files, keys } = fakes();
    const other = "b0000000-0000-0000-0000-000000000002";
    await createMessageShare(folder, keychain)!.open(PERSON, new Uint8Array([1]));
    keys.set(`${GROUP}/${shareKeyName(other)}`, "Ag==");
    await createMessageShare(folder, keychain)!.forget(other, true);
    expect(keys.has(`${GROUP}/${shareKeyName(other)}`)).toBe(false);
    expect(JSON.parse(files.get("current.json")!)).toEqual({ v: 1, profileId: PERSON });
    await createMessageShare(folder, keychain)!.forget(PERSON);
    expect(files.has("current.json")).toBe(false);
  });

  it("forgets the key and who is signed in", async () => {
    const { folder, keychain, files, keys } = fakes();
    const share = createMessageShare(folder, keychain)!;
    await share.open(PERSON, new Uint8Array([1]));
    await share.forget(PERSON);
    expect(keys.size).toBe(0);
    expect(files.has("current.json")).toBe(false);
  });

  it("leaves the person signed in now when someone else's details go", async () => {
    const { folder, keychain, files, keys } = fakes();
    const share = createMessageShare(folder, keychain)!;
    const other = "c0000000-0000-0000-0000-000000000002";
    await share.open(PERSON, new Uint8Array([1]));
    await share.forget(other);
    expect(JSON.parse(files.get("current.json")!)).toEqual({ v: 1, profileId: PERSON });
    expect(keys.has(`${GROUP}/${shareKeyName(PERSON)}`)).toBe(true);
  });

  it("clears a person an earlier run left behind, while nobody is signed in", async () => {
    const { folder, keychain, files } = fakes();
    files.set("current.json", JSON.stringify({ v: 1, profileId: PERSON }));
    await createMessageShare(folder, keychain)!.clear();
    expect(files.has("current.json")).toBe(false);
  });

  it("still forgets who is signed in when the key will not delete", async () => {
    const { folder, keychain, files } = fakes();
    const share = createMessageShare(folder, keychain)!;
    await share.open(PERSON, new Uint8Array([1]));
    jest.mocked(keychain.remove).mockRejectedValue(new Error("missing entitlement"));
    await share.forget(PERSON);
    expect(files.has("current.json")).toBe(false);
  });

  it("logs a failure and carries on, since only the push's text depends on it", async () => {
    const { folder, keychain } = fakes();
    jest.mocked(keychain.set).mockRejectedValue(new Error("missing entitlement"));
    await expect(createMessageShare(folder, keychain)!.open(PERSON, new Uint8Array([1]))).resolves.toBeUndefined();
    expect(logWarn).toHaveBeenCalledWith("Message push details not shared", expect.any(Error), { route: "/messages", step: "share_open" });
  });
});
