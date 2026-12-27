import { describe, expect, it } from "vitest";
import type { ContactList, ContactListEntry } from "./contactList";
import { PHOTOS_AT_ONCE, contactListPhotos } from "./contactListPhotos";

const person = (id: string, photo: string | null) => ({ id, name: id, initials: "AB", photo, phone: null, email: null, birthday: null });
const entry = (id: string, householdPhoto: string | null, photos: (string | null)[]): ContactListEntry => ({
  id,
  title: id,
  householdPhoto,
  people: photos.map((photo, i) => person(`${id}-${i}`, photo)),
  alsoListed: [],
  homePhone: null,
  address: null,
  anniversary: null,
});
const list = (entries: ContactListEntry[]): ContactList => ({ groups: [], churchName: "", printedOn: "", entries });

describe("contactListPhotos", () => {
  it("loads a household's photo in place of its people's, and a person's own otherwise", async () => {
    const asked: string[] = [];
    const photos = await contactListPhotos(
      list([entry("f1", "house", ["henry", "harriet"]), entry("p5", null, ["ada"]), entry("p6", null, [null])]),
      async (link) => {
        asked.push(link);
        return `data:${link}`;
      },
    );
    expect(asked.sort()).toEqual(["ada", "house"]);
    expect(photos).toEqual({ house: "data:house", ada: "data:ada" });
  });

  it("goes on without a photo that fails, whether it throws or comes back empty", async () => {
    const photos = await contactListPhotos(list([entry("a", null, ["one", "two", "three"])]), async (link) => {
      if (link === "one") throw new Error("offline");
      return link === "two" ? null : "data:three";
    });
    expect(photos).toEqual({ three: "data:three" });
  });

  it("loads each person's own photo when the household photo fails", async () => {
    const photos = await contactListPhotos(list([entry("f1", "house", ["henry", null])]), async (link) =>
      link === "house" ? null : `data:${link}`,
    );
    expect(photos).toEqual({ henry: "data:henry" });
  });

  it("loads at most a few at a time, each link once, and settles only when all have", async () => {
    let running = 0;
    let most = 0;
    let calls = 0;
    const links = Array.from({ length: 40 }, (_, i) => `p${i % 30}`);
    const photos = await contactListPhotos(list([entry("a", null, links)]), async (link) => {
      calls += 1;
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      return `data:${link}`;
    });
    expect(most).toBe(PHOTOS_AT_ONCE);
    expect(calls).toBe(30);
    expect(Object.keys(photos)).toHaveLength(30);
  });
});
