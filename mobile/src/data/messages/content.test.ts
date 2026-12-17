import { decodeBody, encodeBody, isPhotoPath, TEXT_MAX, type Body, type PhotoRef } from "./content";
import { fromBytea, groupIdOf, identityOf, readIdentity, toBytea } from "./identity";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const KEY = "A".repeat(43) + "=";
const photo: PhotoRef = { path: `${A}/messages/${B}/${C}`, key: KEY, w: 2048, h: 1536 };

describe("message bodies", () => {
  it.each<Body>([
    { k: "text", text: "See you at 6", mentions: [A] },
    { k: "text", text: "Me too", mentions: [], replyTo: B },
    { k: "text", text: "", mentions: [], photos: [photo, { ...photo, w: 600, h: 800 }] },
    { k: "edit", target: A, text: "See you at 7", mentions: [] },
    { k: "delete", target: A },
    { k: "reaction", target: A, emoji: "👍", on: true },
    { k: "seen", target: B },
    { k: "typing" },
    { k: "name", name: "Meal train" },
  ])("reads back a $k body", (body) => {
    expect(decodeBody(encodeBody(body))).toEqual(body);
  });

  it("refuses what it doesn't know, so a newer phone's message is skipped", () => {
    const raw = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    expect(decodeBody(raw({ v: 2, k: "text", text: "hi" }))).toBeNull();
    expect(decodeBody(raw({ v: 1, k: "poll" }))).toBeNull();
    expect(decodeBody(raw({ v: 1, k: "text", text: "   " }))).toBeNull();
    expect(decodeBody(raw({ v: 1, k: "text", text: "x".repeat(TEXT_MAX + 1) }))).toBeNull();
    expect(decodeBody(raw({ v: 1, k: "text", text: "hi", mentions: ["not-an-id"] }))).toBeNull();
    expect(decodeBody(raw({ v: 1, k: "delete", target: "x" }))).toBeNull();
    expect(decodeBody(new Uint8Array([255, 0, 1]))).toBeNull();
    expect(decodeBody(raw("text"))).toBeNull();
  });

  it("refuses a reply or photo it can't trust", () => {
    const raw = (value: unknown) => new TextEncoder().encode(JSON.stringify({ v: 1, k: "text", mentions: [], ...(value as object) }));
    expect(decodeBody(raw({ text: "hi", replyTo: "not-an-id" }))).toBeNull();
    expect(decodeBody(raw({ text: "" }))).toBeNull();
    expect(decodeBody(raw({ text: "", photos: [] }))).toBeNull();
    expect(decodeBody(raw({ text: "hi", photos: Array(5).fill(photo) }))).toBeNull();
    expect(decodeBody(raw({ text: "hi", photos: [{ ...photo, path: `${A}/profiles/${B}/${C}` }] }))).toBeNull();
    expect(decodeBody(raw({ text: "hi", photos: [{ ...photo, path: `${A}/messages/${B}/../${C}` }] }))).toBeNull();
    expect(decodeBody(raw({ text: "hi", photos: [{ ...photo, key: "short" }] }))).toBeNull();
    expect(decodeBody(raw({ text: "hi", photos: [{ ...photo, w: 4096 }] }))).toBeNull();
    expect(decodeBody(raw({ text: "hi", photos: [{ ...photo, h: 0 }] }))).toBeNull();
  });

  it("tells a photo of this conversation from another's", () => {
    expect(isPhotoPath(photo.path, B)).toBe(true);
    expect(isPhotoPath(photo.path, C)).toBe(false);
  });

  it("sends no more mentions than a reader takes", () => {
    const many = Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const body = decodeBody(encodeBody({ k: "text", text: "Everyone", mentions: many }));
    expect(body).toEqual({ k: "text", text: "Everyone", mentions: many.slice(0, 100) });
  });

  it("reads a text with no mention list", () => {
    expect(decodeBody(new TextEncoder().encode(JSON.stringify({ v: 1, k: "text", text: "hi" })))).toEqual({
      k: "text",
      text: "hi",
      mentions: [],
    });
  });
});

describe("identities and bytes", () => {
  it("names a device by its person and its own id", () => {
    expect(readIdentity(identityOf(A, B))).toEqual({ profileId: A, deviceId: B });
    expect(readIdentity(new TextEncoder().encode(`${A}:${B}:x`))).toBeNull();
    expect(readIdentity(new TextEncoder().encode("someone"))).toBeNull();
    expect(readIdentity(new Uint8Array([255]))).toBeNull();
  });

  it("names a conversation's group for the device that made it", () => {
    expect(new TextDecoder().decode(groupIdOf(A, B))).toBe(`${A}:${B}`);
  });

  it("writes and reads a bytea", () => {
    expect(toBytea(new Uint8Array([0, 15, 255]))).toBe("\\x000fff");
    expect(fromBytea("\\x000fff")).toEqual(new Uint8Array([0, 15, 255]));
    expect(fromBytea("\\x0")).toBeNull();
    expect(fromBytea("000f")).toBeNull();
    expect(fromBytea(null)).toBeNull();
  });
});
