import { messagesMls, RELOAD_NOTE } from "./devMls";
import { createMessages } from "./index";
import { fakeChurch, lockDeps, phone } from "./testWorld";

const ANN = "a0000000-0000-4000-8000-000000000001";

function annsPhone() {
  const ann = phone(fakeChurch({ [ANN]: { first: "Ann", last: "Lee" } }), ANN, 1);
  let ids = 0;
  /** The app's JavaScript started again in the same process: nothing of the last start is closed. */
  const start = (dev: boolean) =>
    createMessages({
      server: ann.server,
      mls: messagesMls(ann.mls, ann.folder, dev),
      folder: ann.folder,
      passkeys: null,
      ...lockDeps(ann.folder, ann.stores, () => ann.saved.value),
      foreground: { active: () => true, listen: () => () => undefined },
      newId: () => `00000001-0000-4000-8000-${String((ids += 1)).padStart(12, "0")}`,
    });
  return { ann, start };
}

describe("Messages after a code reload", () => {
  it("is set up again in the development build, with the store still open from before", async () => {
    const { ann, start } = annsPhone();
    await expect(start(true).setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });

    const reloaded = start(true);

    await expect(reloaded.setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    await expect(reloaded.conversations(ann.viewer)).resolves.toEqual([]);
    expect([...ann.stores.values()].filter((d) => d.open)).toHaveLength(1);
  });

  it("fails without it, which is what a store opened twice must do", async () => {
    const { ann, start } = annsPhone();
    await start(false).setUpMessages(ann.viewer);

    await expect(start(false).setUpMessages(ann.viewer)).resolves.toMatchObject({ ok: false });
  });

  it("keeps the note out of every person's folder, so signing out leaves it", async () => {
    const { ann, start } = annsPhone();
    await start(true).setUpMessages(ann.viewer);
    expect([...ann.folder.files.keys()]).toContain(RELOAD_NOTE);
  });
});

describe("messagesMls", () => {
  it("is the module itself outside the development build", () => {
    const { ann } = annsPhone();
    expect(messagesMls(ann.mls, ann.folder, false)).toBe(ann.mls);
  });

  it("is the module itself where there is no messages folder", () => {
    const { ann } = annsPhone();
    expect(messagesMls(ann.mls, null, true)).toBe(ann.mls);
    expect(messagesMls(null, ann.folder, true)).toBeNull();
  });
});
