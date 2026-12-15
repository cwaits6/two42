import { decodeFields, encodeFields, fromBase64, readUint32, toBase64, uint32 } from "./wire";

describe("fields", () => {
  it("come back as they went in, empty ones included", () => {
    const fields = [new Uint8Array([1, 2, 3]), new Uint8Array(), new Uint8Array(300).fill(7)];
    const framed = encodeFields(fields);
    expect(framed.length).toBe(3 + 0 + 300 + 12);
    expect(Array.from(framed.subarray(0, 7))).toEqual([0, 0, 0, 3, 1, 2, 3]);
    expect(decodeFields(framed)).toEqual(fields);
  });

  it("are read from a view into a larger buffer", () => {
    const framed = encodeFields([new Uint8Array([9, 8])]);
    const reply = new Uint8Array(framed.length + 1);
    reply.set(framed, 1);
    expect(decodeFields(reply.subarray(1))).toEqual([new Uint8Array([9, 8])]);
  });

  it("are refused when cut short", () => {
    const framed = encodeFields([new Uint8Array([1, 2, 3])]);
    expect(decodeFields(framed.subarray(0, framed.length - 1))).toBeNull();
    expect(decodeFields(new Uint8Array([0, 0]))).toBeNull();
    expect(decodeFields(new Uint8Array())).toEqual([]);
  });

  it("carry numbers big-endian", () => {
    expect(Array.from(uint32(0x01020304))).toEqual([1, 2, 3, 4]);
    expect(readUint32(uint32(4_000_000_000))).toBe(4_000_000_000);
  });
});

describe("base64", () => {
  it.each([0, 1, 2, 3, 4, 255, 1024])("round-trips %d bytes", (length) => {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 255);
    const encoded = toBase64(bytes);
    expect(encoded).toBe(Buffer.from(bytes).toString("base64"));
    expect(fromBase64(encoded)).toEqual(bytes);
  });

  it("refuses text that is not base64", () => {
    expect(fromBase64("abc")).toBeNull();
    expect(fromBase64("ab!d")).toBeNull();
    expect(fromBase64("=abc")).toBeNull();
  });
});
