import { createMessageFiles, memoryFolder, type Folder } from "./files";

const ME = "a0000000-0000-4000-8000-000000000001";
const STORE = `${ME}/device.store`;

/** A messages folder and its copy in the extension's app group, both in memory. */
function withShared(opts: { journal?: boolean } = {}) {
  const folder = memoryFolder();
  const shared = new Map<string, string>();
  const both: Folder = {
    ...folder,
    sharedRoot: () => "/group/messages",
    async moveToShared(file) {
      if (shared.has(file)) return true;
      if (!folder.files.has(file) || opts.journal) return false;
      shared.set(file, folder.files.get(file)!);
      folder.files.delete(file);
      return true;
    },
    sharedExists: async (path) => shared.has(path),
    async sharedRemove(path) {
      for (const key of [...shared.keys()]) if (key === path || key.startsWith(`${path}/`)) shared.delete(key);
    },
  };
  return { folder, shared, both };
}

describe("the store in the extension's shared folder", () => {
  it("stays where it is in a build without the extension", async () => {
    const files = createMessageFiles(memoryFolder(), ME);
    await files.prepare();
    expect(files.storePath()).toBe(`/support/messages/${STORE}`);
  });

  it("starts there when the phone has none yet", async () => {
    const { both } = withShared();
    const files = createMessageFiles(both, ME);
    await files.prepare();
    expect(files.storePath()).toBe(`/group/messages/${STORE}`);
    expect(await files.storeExists()).toBe(false);
  });

  it("moves there, so the device opens it there", async () => {
    const { folder, shared, both } = withShared();
    folder.files.set(STORE, "keys");
    const files = createMessageFiles(both, ME);
    await files.prepare();
    expect(shared.get(STORE)).toBe("keys");
    expect(folder.files.has(STORE)).toBe(false);
    expect(files.storePath()).toBe(`/group/messages/${STORE}`);
    expect(await files.storeExists()).toBe(true);
  });

  it("stays put while a cut-short write's journal is beside it, and opens where it is", async () => {
    const { folder, both } = withShared({ journal: true });
    folder.files.set(STORE, "keys");
    const files = createMessageFiles(both, ME);
    await files.prepare();
    expect(files.storePath()).toBe(`/support/messages/${STORE}`);
    expect(await files.storeExists()).toBe(true);
  });

  it("goes from both folders with the person's messages", async () => {
    const { folder, shared, both } = withShared();
    folder.files.set(`${ME}/device.json`, "{}");
    shared.set(STORE, "keys");
    shared.set(`${ME}/push.json`, "{}");
    await createMessageFiles(both, ME).wipe();
    expect(folder.files.size).toBe(0);
    expect(shared.size).toBe(0);
  });
});
