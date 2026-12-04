import { renderHook, waitFor } from "@testing-library/react-native";

import { backend } from "@/services";

import { photoLinks, usePhotoLink } from "./photoLinks";

jest.mock("@/services", () => ({
  backend: { photoLinks: jest.fn() },
  session: { get: () => ({ status: "signedIn" }), subscribe: () => () => {} },
}));

const sign = backend.photoLinks as jest.Mock;

describe("usePhotoLink", () => {
  beforeEach(() => {
    photoLinks.clear();
    sign.mockReset();
    sign.mockImplementation(async (keys: string[]) => new Map(keys.map((key) => [key, `${key}?token`])));
  });

  it("shows the link once it is signed, and signs it once", async () => {
    const { result } = await renderHook(() => usePhotoLink("a"));
    await waitFor(() => expect(result.current).toBe("a?token"));
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it("signs again after the photo is forgotten", async () => {
    const { result } = await renderHook(() => usePhotoLink("b"));
    await waitFor(() => expect(result.current).toBe("b?token"));
    photoLinks.forget("b");
    await waitFor(() => expect(sign).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current).toBe("b?token"));
  });
});
