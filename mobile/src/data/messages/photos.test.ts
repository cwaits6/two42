import { memoryFolder } from "./files";
import { createPhotos, fitWithin, isJpeg, photoKey, preparePhoto, STORED_MAX, type PhotoStorage } from "./photos";
import { fakeChurch, memoryDisk, nodePhotoCrypto, phone, settled } from "./testWorld";

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const CAT = "c0000000-0000-4000-8000-000000000003";
const ORG = "0f000000-0000-4000-8000-000000000001";
const CONVERSATION = "c0000000-0000-4000-8000-000000000099";

/** A JPEG's first bytes, its JFIF marker, and a camera's Exif block with a place in it. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode("JFIF Exif GPS 41.88,-87.63"), 0xff, 0xd9]);
const ascii = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

describe("preparing a photo", () => {
  it("brings the longest edge down to 2048 and keeps the shape", () => {
    expect(fitWithin(4032, 3024, 2048)).toEqual({ w: 2048, h: 1536 });
    expect(fitWithin(3024, 4032, 2048)).toEqual({ w: 1536, h: 2048 });
    expect(fitWithin(800, 600, 2048)).toEqual({ w: 800, h: 600 });
  });

  it("re-encodes at 2048 and 0.85, and only tries smaller when the file is over the bucket's limit", async () => {
    const tries: string[] = [];
    const resize = jest.fn(async (_source: unknown, edge: number, quality: number) => {
      tries.push(`${edge}@${quality}`);
      return { uri: `file:///${edge}-${quality}.jpg`, w: edge, h: edge, size: tries.length < 3 ? STORED_MAX : 1000 };
    });
    const discarded: string[] = [];
    const discard = async (uri: string) => void discarded.push(uri);
    await expect(preparePhoto({ uri: "file:///a.heic", width: 4032, height: 3024 }, resize, discard)).resolves.toEqual({
      uri: "file:///1600-0.7.jpg",
      w: 1600,
      h: 1600,
    });
    expect(tries).toEqual(["2048@0.85", "2048@0.7", "1600@0.7"]);
    expect(discarded).toEqual(["file:///2048-0.85.jpg", "file:///2048-0.7.jpg"]);
  });

  it("gives up on a photo too large at every size", async () => {
    const resize = async () => ({ uri: "file:///x.jpg", w: 2048, h: 2048, size: STORED_MAX });
    const discard = jest.fn(async () => undefined);
    await expect(preparePhoto({ uri: "file:///a.jpg", width: 9000, height: 9000 }, resize, discard)).resolves.toBeNull();
    expect(discard).toHaveBeenCalledTimes(3);
  });
});

describe("a photo's file", () => {
  function setUp(storage: Partial<PhotoStorage> = {}) {
    const folder = memoryFolder();
    const disk = memoryDisk(folder);
    disk.outside.set("file:///picked.jpg", JPEG);
    const stored = new Map<string, Uint8Array>();
    const bucket: PhotoStorage = {
      upload: async (key, sealed) => (stored.has(key) ? "exists" : (stored.set(key, sealed), "ok")),
      download: async (key) => stored.get(key) ?? null,
      remove: async (keys) => keys.every((key) => stored.delete(key)),
      ...storage,
    };
    let n = 0;
    const photos = createPhotos({ crypto: nodePhotoCrypto, disk, storage: bucket }, folder, { profileId: ANN, orgId: ORG }, () => {
      n += 1;
      return `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    });
    return { folder, disk, stored, photos };
  }

  it("is stored as ciphertext under the org's messages key, and opens with its own key", async () => {
    const { stored, photos, folder } = setUp();
    const kept = await photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 2048, h: 1536 });
    expect(kept.path).toBe(photoKey(ORG, CONVERSATION, kept.id));
    expect(kept.path).toBe(`${ORG}/messages/${CONVERSATION}/${kept.id}`);
    expect(Buffer.from(kept.key, "base64")).toHaveLength(32);
    await expect(photos.upload(CONVERSATION, kept)).resolves.toBe(true);
    const sealed = stored.get(kept.path)!;
    expect(isJpeg(sealed)).toBe(false);
    expect(ascii(sealed)).not.toMatch(/JFIF|Exif|GPS/);
    // A fresh phone, with nothing kept, fetches and opens it.
    folder.files.clear();
    const uri = await photos.open(CONVERSATION, kept);
    expect(uri).toBe(`file:///support/messages/${ANN}/photos/${CONVERSATION}/${kept.id}.jpg`);
  });

  it("gives every photo its own key", async () => {
    const { photos, disk } = setUp();
    disk.outside.set("file:///picked-2.jpg", JPEG);
    const one = await photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 1, h: 1 });
    const two = await photos.keep(CONVERSATION, { uri: "file:///picked-2.jpg", w: 1, h: 1 });
    expect(one.key).not.toBe(two.key);
  });

  it("removes the resized photo it was picked as, once the copy is kept", async () => {
    const { photos, disk, folder } = setUp();
    const kept = await photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 1, h: 1 });
    expect(disk.outside.has("file:///picked.jpg")).toBe(false);
    expect(folder.files.has(`${ANN}/photos/${CONVERSATION}/${kept.id}.jpg`)).toBe(true);
  });

  it("removes the resized photo it was picked as when the copy can't be written", async () => {
    const { photos, disk } = setUp();
    const write = disk.write;
    disk.write = async (uri, bytes) => (uri === "file:///picked.jpg" ? write(uri, bytes) : Promise.reject(new Error("disk full")));
    await expect(photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 1, h: 1 })).rejects.toThrow("disk full");
    expect(disk.outside.has("file:///picked.jpg")).toBe(false);
  });

  it("keeps the copy when the picked photo can't be removed", async () => {
    const { photos, disk } = setUp();
    disk.remove = async () => {
      throw new Error("read-only");
    };
    await expect(photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 1, h: 1 })).resolves.toMatchObject({ uploaded: false });
  });

  it("shows nothing for a file that won't open with the key, or that isn't a JPEG", async () => {
    const { stored, photos, folder } = setUp();
    const kept = await photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 1, h: 1 });
    await photos.upload(CONVERSATION, kept);
    folder.files.clear();
    const other = await nodePhotoCrypto.newKey();
    await expect(photos.open(CONVERSATION, { ...kept, key: other })).resolves.toBeNull();
    stored.set(kept.path, await nodePhotoCrypto.seal(new TextEncoder().encode("<svg/>"), kept.key));
    await expect(photos.open(CONVERSATION, kept)).resolves.toBeNull();
  });

  it("doesn't write a photo back when it, its conversation or the session goes while it opens", async () => {
    for (const leave of ["drop", "forget", "close"] as const) {
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      const { stored, photos, folder } = setUp({
        download: async (key) => {
          await held;
          return stored.get(key) ?? null;
        },
      });
      const kept = await photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 1, h: 1 });
      await photos.upload(CONVERSATION, kept);
      folder.files.clear();
      const opening = photos.open(CONVERSATION, kept);
      await settled();
      if (leave === "drop") await photos.drop(CONVERSATION, [kept.id]);
      else if (leave === "forget") photos.forget(CONVERSATION);
      else photos.close();
      release();
      await expect(opening).resolves.toBeNull();
      expect(folder.files.size).toBe(0);
    }
  });

  it("removes the opened copy when the photo is dropped while it is being written", async () => {
    const { stored, photos, folder, disk } = setUp();
    const kept = await photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 1, h: 1 });
    await photos.upload(CONVERSATION, kept);
    expect(stored.size).toBe(1);
    folder.files.clear();
    const write = disk.write;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let started: () => void = () => undefined;
    const writing = new Promise<void>((resolve) => (started = resolve));
    disk.write = async (uri, bytes) => {
      started();
      await held;
      return write(uri, bytes);
    };
    const opening = photos.open(CONVERSATION, kept);
    await writing;
    await photos.drop(CONVERSATION, [kept.id]);
    release();
    await expect(opening).resolves.toBeNull();
    expect(folder.files.size).toBe(0);
  });

  it("counts a file an earlier try already stored as uploaded", async () => {
    const { photos } = setUp({ upload: async () => "exists" });
    const kept = await photos.keep(CONVERSATION, { uri: "file:///picked.jpg", w: 1, h: 1 });
    await expect(photos.upload(CONVERSATION, kept)).resolves.toBe(true);
  });
});

describe("photos between two phones", () => {
  async function talking() {
    const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" }, [BEN]: { first: "Ben", last: "Ortiz" }, [CAT]: { first: "Cat", last: "Moss" } });
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    const b = ben.start();
    await a.setUpMessages(ann.viewer);
    await b.setUpMessages(ben.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const id = started.conversationId;
    const annSide = await a.openConversation(ann.viewer, id);
    annSide.send("Hello Ben", []);
    await settled();
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    // Both apps in front, so each hears the other's messages as they land.
    a.watchMessages(ann.viewer, () => undefined);
    b.watchMessages(ben.viewer, () => undefined);
    await settled();
    ann.disk.outside.set("file:///picked.jpg", JPEG);
    return { c, ann, ben, a, b, id, annSide, benSide };
  }

  it("arrives on the other phone, whose copy is the JPEG, while the bucket holds only ciphertext", async () => {
    const { c, ben, id, annSide, benSide } = await talking();
    annSide.send("Dinner", [], { photos: [{ uri: "file:///picked.jpg", w: 2048, h: 1536 }] });
    await settled();
    const mine = annSide.get().messages.at(-1)!;
    expect(mine).toMatchObject({ status: "sent", text: "Dinner", photos: [{ w: 2048, h: 1536 }] });
    const [key] = [...c.bucket.keys()];
    expect(key).toBe(`${ORG}/messages/${id}/${mine.photos[0].id}`);
    expect(ascii(c.bucket.get(key)!.bytes)).not.toMatch(/JFIF|Exif/);

    await settled();
    const theirs = benSide.get().messages.at(-1)!;
    expect(theirs).toMatchObject({ text: "Dinner", photos: [{ id: mine.photos[0].id, w: 2048, h: 1536 }] });
    const uri = await benSide.photo(theirs.photos[0].id);
    expect(uri).toBe(`file:///support/messages/${BEN}/photos/${id}/${theirs.photos[0].id}.jpg`);
    await expect(ben.disk.read(uri!)).resolves.toEqual(JPEG);
  });

  it("sends a message of photos alone, and lists it as Photo", async () => {
    const { a, ann, annSide } = await talking();
    annSide.send("  ", [], { photos: [{ uri: "file:///picked.jpg", w: 10, h: 10 }] });
    await settled();
    expect(annSide.get().messages.at(-1)).toMatchObject({ text: "", status: "sent" });
    expect((await a.conversations(ann.viewer))[0].preview).toBe("You: Photo");
  });

  it("shows Not sent when the upload fails, and the retry sends the message once without uploading again", async () => {
    const { c, ann, b, ben, id, annSide } = await talking();
    ann.disk.outside.set("file:///second.jpg", JPEG);
    ann.online.value = false;
    annSide.send("Two photos", [], {
      photos: [
        { uri: "file:///picked.jpg", w: 10, h: 10 },
        { uri: "file:///second.jpg", w: 10, h: 10 },
      ],
    });
    await settled();
    const failed = annSide.get().messages.at(-1)!;
    expect(failed.status).toBe("failed");
    expect(c.bucket.size).toBe(0);

    ann.online.value = true;
    annSide.retry(failed.id);
    await settled();
    expect(annSide.get().messages.at(-1)).toMatchObject({ id: failed.id, status: "sent" });
    expect(c.bucket.size).toBe(2);
    const rows = c.conversations.get(id)!.rows.filter((r) => r.id === failed.id);
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.seq)).size).toBe(1);
    const opened = await b.openConversation(ben.viewer, id);
    await settled();
    expect(opened.get().messages.filter((m) => m.text === "Two photos")).toHaveLength(1);
  });

  it("shows Not sent when the photo is stored but the phone can't save that it was", async () => {
    const { c, ann, annSide } = await talking();
    const write = ann.folder.write;
    let failOnce = true;
    ann.folder.write = async (path, text) => {
      if (failOnce && c.bucket.size > 0) {
        failOnce = false;
        throw new Error("disk full");
      }
      return write(path, text);
    };
    annSide.send("Dinner", [], { photos: [{ uri: "file:///picked.jpg", w: 10, h: 10 }] });
    await settled();
    expect(c.bucket.size).toBe(1);
    expect(annSide.get().messages.at(-1)).toMatchObject({ text: "Dinner", status: "failed" });
  });

  it("removes the stored files and every opened copy when the sender deletes the message", async () => {
    const { c, ann, ben, id, annSide, benSide } = await talking();
    annSide.send("", [], { photos: [{ uri: "file:///picked.jpg", w: 10, h: 10 }] });
    await settled();
    const sent = annSide.get().messages.at(-1)!;
    await benSide.photo(sent.photos[0].id);
    const copy = `${BEN}/photos/${id}/${sent.photos[0].id}.jpg`;
    expect(ben.folder.files.has(copy)).toBe(true);

    await expect(annSide.remove(sent.id)).resolves.toEqual({ ok: true });
    await settled();
    expect(c.bucket.size).toBe(0);
    expect(ann.folder.files.has(`${ANN}/photos/${id}/${sent.photos[0].id}.jpg`)).toBe(false);
    expect(benSide.get().messages.at(-1)).toMatchObject({ deleted: true, photos: [] });
    expect(ben.folder.files.has(copy)).toBe(false);
  });

  it("removes every opened copy when a church admin removes the message, and shows no photo on either phone", async () => {
    const { c, ann, ben, id, annSide, benSide } = await talking();
    annSide.send("Dinner", [], { photos: [{ uri: "file:///picked.jpg", w: 10, h: 10 }] });
    await settled();
    const sent = annSide.get().messages.at(-1)!;
    await benSide.photo(sent.photos[0].id);
    const copies = [`${ANN}/photos/${id}/${sent.photos[0].id}.jpg`, `${BEN}/photos/${id}/${sent.photos[0].id}.jpg`];
    expect(ann.folder.files.has(copies[0])).toBe(true);
    expect(ben.folder.files.has(copies[1])).toBe(true);

    c.churchRemoves(id, sent.id);
    await settled();
    for (const side of [annSide, benSide]) {
      expect(side.get().messages.at(-1)).toMatchObject({ text: "", removedByChurch: true, deleted: false, photos: [] });
    }
    expect(ann.folder.files.has(copies[0])).toBe(false);
    expect(ben.folder.files.has(copies[1])).toBe(false);
  });

  it("keeps the order things were sent in when a text follows photos straight away", async () => {
    const { annSide } = await talking();
    annSide.send("Photo first", [], { photos: [{ uri: "file:///picked.jpg", w: 10, h: 10 }] });
    annSide.send("Text second", []);
    await settled();
    expect(annSide.get().messages.slice(-2).map((m) => m.text)).toEqual(["Photo first", "Text second"]);
  });

  it("sends the photos that could be kept when another can't be read", async () => {
    const { annSide } = await talking();
    annSide.send("Two photos", [], {
      photos: [
        { uri: "file:///picked.jpg", w: 10, h: 10 },
        { uri: "file:///gone.jpg", w: 10, h: 10 },
      ],
    });
    await settled();
    expect(annSide.get().messages.at(-1)).toMatchObject({ text: "Two photos", status: "sent", photos: [{ w: 10, h: 10 }] });
  });

  it("carries what a reply answers inside the ciphertext", async () => {
    const { benSide, annSide } = await talking();
    const original = annSide.get().messages[0];
    benSide.send("Hi Ann", [], { replyTo: original.id });
    await settled();
    expect(benSide.get().messages.at(-1)).toMatchObject({ text: "Hi Ann", replyTo: original.id });
    await settled();
    expect(annSide.get().messages.at(-1)).toMatchObject({ text: "Hi Ann", replyTo: original.id });
  });

  it("drops a reply's link to a message that isn't in the conversation", async () => {
    const { benSide } = await talking();
    benSide.send("Hi", [], { replyTo: "e0000000-0000-4000-8000-000000000001" });
    await settled();
    expect(benSide.get().messages.at(-1)).toMatchObject({ text: "Hi", replyTo: null });
  });

  it("deletes a conversation's opened photos when the person leaves it or signs out", async () => {
    const { a, ann, annSide } = await talking();
    annSide.send("", [], { photos: [{ uri: "file:///picked.jpg", w: 10, h: 10 }] });
    await settled();
    expect([...ann.folder.files.keys()].some((k) => k.startsWith(`${ANN}/photos/`))).toBe(true);
    await a.leaveMessages(ANN, "delete");
    expect([...ann.folder.files.keys()].some((k) => k.startsWith(`${ANN}/photos/`))).toBe(false);
  });
});
