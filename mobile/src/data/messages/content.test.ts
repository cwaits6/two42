import { decodeBody, encodeBody, TEXT_MAX, type Body } from "./content";
import { fromBytea, groupIdOf, identityOf, readIdentity, toBytea } from "./identity";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("message bodies", () => {
  it.each<Body>([
    { k: "text", text: "See you at 6", mentions: [A] },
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
