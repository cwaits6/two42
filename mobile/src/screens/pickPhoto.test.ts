import { ImageManipulator } from "expo-image-manipulator";
import { launchImageLibraryAsync } from "expo-image-picker";

import { AVATAR_EDGE } from "@/shared/avatarCrop";

import { base64Bytes, cropToJpeg, pickHouseholdJpeg, pickPhoto, pickSquareJpeg } from "./pickPhoto";

const mockCalls: unknown[][] = [];
const mockSave = jest.fn();
jest.mock("expo-image-manipulator", () => {
  const context = {
    crop: (area: unknown) => (mockCalls.push(["crop", area]), context),
    resize: (size: unknown) => (mockCalls.push(["resize", size]), context),
    renderAsync: async () => ({ saveAsync: mockSave }),
  };
  return { SaveFormat: { JPEG: "jpeg" }, ImageManipulator: { manipulate: jest.fn(() => context) } };
});
jest.mock("expo-image-picker", () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock("@/config", () => ({ DEMO_MODE: false }));
jest.mock("@/demo/photos", () => ({ demoPickedPhoto: () => undefined }));

const launch = jest.mocked(launchImageLibraryAsync);

beforeEach(() => {
  mockCalls.length = 0;
  mockSave.mockReset();
  jest.mocked(ImageManipulator.manipulate).mockClear();
});

describe("base64Bytes", () => {
  it("decodes to the exact bytes, high values included", () => {
    expect([...new Uint8Array(base64Bytes("/9j/4AA="))]).toEqual([0xff, 0xd8, 0xff, 0xe0, 0x00]);
  });
});

describe("pickPhoto", () => {
  it("gives the size the photo shows in, not the one it was stored in", async () => {
    launch.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///stored.heic", width: 4000, height: 3000 }] } as never);
    mockSave.mockResolvedValue({ uri: "file:///turned.jpg", width: 3000, height: 4000 });
    expect(await pickPhoto()).toEqual({ uri: "file:///turned.jpg", width: 3000, height: 4000 });
    expect(launch.mock.calls[0][0]).not.toHaveProperty("allowsEditing");
  });

  it("is null when nothing is picked", async () => {
    launch.mockResolvedValue({ canceled: true, assets: null });
    expect(await pickPhoto()).toBeNull();
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });
});

describe("the phone's photo picker", () => {
  it.each([
    ["a profile photo", pickSquareJpeg],
    ["a cover photo", pickPhoto],
    ["a household photo", pickHouseholdJpeg],
  ])("opens for %s without the older chooser", async (_name, pick) => {
    launch.mockClear();
    launch.mockResolvedValue({ canceled: true, assets: null });
    expect(await pick()).toBeNull();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0][0]).toMatchObject({ mediaTypes: "images" });
    // `legacy` leaves Android's photo picker, which needs no permission.
    expect(launch.mock.calls[0][0]).not.toHaveProperty("legacy");
  });

  it("gives a profile photo's bytes, no larger than the web saves", async () => {
    launch.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///p.jpg", width: 4000, height: 4000 }] } as never);
    mockSave.mockResolvedValue({ uri: "file:///s.jpg", base64: btoa("xyz") });
    expect((await pickSquareJpeg())?.byteLength).toBe(3);
    expect(mockCalls).toEqual([["resize", { width: AVATAR_EDGE }]]);
  });
});

describe("pickHouseholdJpeg", () => {
  const picked = (width: number, height: number) => {
    launch.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///p.jpg", width, height }] } as never);
    mockSave.mockResolvedValueOnce({ uri: "file:///p.jpg", width, height });
  };
  const bytes = (count: number) => ({ uri: "file:///s.jpg", base64: btoa("x".repeat(count)) });

  it("keeps the whole photo, its longer edge no larger than the web saves", async () => {
    picked(3000, 4000);
    mockSave.mockResolvedValueOnce(bytes(3));
    expect((await pickHouseholdJpeg())?.byteLength).toBe(3);
    expect(mockCalls).toEqual([
      ["crop", { originX: 0, originY: 0, width: 3000, height: 4000 }],
      ["resize", { width: 750, height: 1000 }],
    ]);
  });

  it("never enlarges a small photo, and lowers the quality of one over the web's limit", async () => {
    picked(600, 400);
    mockSave.mockResolvedValueOnce(bytes(512 * 1024 + 1)).mockResolvedValueOnce(bytes(512 * 1024));
    expect((await pickHouseholdJpeg())?.byteLength).toBe(512 * 1024);
    expect(mockCalls).toContainEqual(["resize", { width: 600, height: 400 }]);
  });
});

describe("cropToJpeg", () => {
  const photo = { uri: "file:///p.jpg", width: 1000, height: 800 };
  const saved = (bytes: number) => ({ uri: "file:///c.jpg", base64: btoa("x".repeat(bytes)) });

  it("crops whole pixels inside the photo, then resizes", async () => {
    mockSave.mockResolvedValue(saved(10));
    const area = { sx: -0.0001, sy: 237.4, width: 1000.0002, height: 562.6 };
    const cropped = await cropToJpeg(photo, area, { width: 900, height: 506 }, 100);
    expect(mockCalls).toEqual([
      ["crop", { originX: 0, originY: 237, width: 1000, height: 563 }],
      ["resize", { width: 900, height: 506 }],
    ]);
    expect(cropped.jpeg.byteLength).toBe(10);
  });

  it("lowers the quality until it fits, and refuses one that never does", async () => {
    const area = { sx: 0, sy: 0, width: 1000, height: 800 };
    mockSave.mockResolvedValueOnce(saved(200)).mockResolvedValueOnce(saved(90));
    expect((await cropToJpeg(photo, area, { width: 1000, height: 800 }, 100)).jpeg.byteLength).toBe(90);
    const [first, second] = mockSave.mock.calls.map(([options]) => options.compress);
    expect(second).toBeLessThan(first);
    mockSave.mockResolvedValue(saved(200));
    await expect(cropToJpeg(photo, area, { width: 1000, height: 800 }, 100)).rejects.toThrow("too large");
  });
});
