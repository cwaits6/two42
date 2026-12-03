import { base64Bytes } from "./pickPhoto";

jest.mock("expo-image-manipulator", () => ({}));
jest.mock("expo-image-picker", () => ({}));

describe("base64Bytes", () => {
  it("decodes to the exact bytes, high values included", () => {
    expect([...new Uint8Array(base64Bytes("/9j/4AA="))]).toEqual([0xff, 0xd8, 0xff, 0xe0, 0x00]);
  });
});
