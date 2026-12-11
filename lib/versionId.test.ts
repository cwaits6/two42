import { describe, expect, it } from "vitest";
import { getVersionId, resolveBuildVersionId } from "@/lib/versionId";

describe("resolveBuildVersionId", () => {
  const all = {
    APP_VERSION_ID: "release-12",
    VERCEL_DEPLOYMENT_ID: "dpl_abc123",
    VERCEL_GIT_COMMIT_SHA: "1111111",
    BUILD_COMMIT: "2222222",
  };

  it("takes each source in order", () => {
    expect(resolveBuildVersionId(all, "3333333")).toBe("release-12");
    expect(resolveBuildVersionId({ ...all, APP_VERSION_ID: undefined }, "3333333")).toBe("dpl_abc123");
    expect(resolveBuildVersionId({ VERCEL_GIT_COMMIT_SHA: "1111111", BUILD_COMMIT: "2222222" }, "3333333")).toBe(
      "1111111"
    );
    expect(resolveBuildVersionId({ BUILD_COMMIT: "2222222" }, "3333333")).toBe("2222222");
    expect(resolveBuildVersionId({}, "3333333")).toBe("3333333");
  });

  it("is null with nothing to go on", () => {
    expect(resolveBuildVersionId({})).toBeNull();
    expect(resolveBuildVersionId({}, "")).toBeNull();
  });

  it("trims a value and skips a blank one", () => {
    expect(resolveBuildVersionId({ APP_VERSION_ID: "  v1.2.3\n" })).toBe("v1.2.3");
    expect(resolveBuildVersionId({ APP_VERSION_ID: "   ", BUILD_COMMIT: "2222222" })).toBe("2222222");
  });

  it("skips a value that is not a plain id", () => {
    for (const bad of ["two words", 'a"b', "a/b", "<script>", "x".repeat(129)]) {
      expect(resolveBuildVersionId({ APP_VERSION_ID: bad }, "3333333"), bad).toBe("3333333");
    }
  });
});

describe("getVersionId", () => {
  it("returns the inlined id without reading the build id", () => {
    expect(
      getVersionId("abc", () => {
        throw new Error("read");
      })
    ).toBe("abc");
  });

  it("falls back to Next's build id, read once", () => {
    let reads = 0;
    const read = () => {
      reads += 1;
      return "next-build-id";
    };
    expect(getVersionId("", read)).toBe("next-build-id");
    expect(getVersionId(undefined, read)).toBe("next-build-id");
    expect(reads).toBe(1);
  });
});
