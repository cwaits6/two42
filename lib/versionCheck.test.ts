import { describe, expect, it } from "vitest";
import { CHECK_INTERVAL_MS, fullLoadTarget, isNewVersion, liveVersionId } from "@/lib/versionCheck";

describe("isNewVersion", () => {
  it("is true only for two known ids that differ", () => {
    expect(isNewVersion("a", "b")).toBe(true);
    expect(isNewVersion("a", "a")).toBe(false);
  });

  it("is false when either id is missing, as after a failed check", () => {
    for (const live of [null, undefined, ""]) expect(isNewVersion("a", live)).toBe(false);
    for (const loaded of [null, undefined, ""]) expect(isNewVersion(loaded, "b")).toBe(false);
  });
});

describe("liveVersionId", () => {
  it("reads the id from the body", () => {
    expect(liveVersionId({ id: "abc" })).toBe("abc");
  });

  it("is null for any other body", () => {
    for (const body of [null, undefined, "abc", 7, [], {}, { id: null }, { id: "" }, { id: 7 }]) {
      expect(liveVersionId(body), JSON.stringify(body)).toBeNull();
    }
  });
});

describe("fullLoadTarget", () => {
  const here = "https://app.example.test/dashboard?tab=1";
  const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
  const link = (href: string, extra: { target?: string; download?: boolean } = {}) => ({
    href,
    target: extra.target ?? "",
    download: extra.download ?? false,
  });

  it("loads an in-app link in full", () => {
    expect(fullLoadTarget(plain, link("https://app.example.test/calendar?view=list#today"), here)).toBe(
      "https://app.example.test/calendar?view=list#today"
    );
    expect(fullLoadTarget(plain, link("https://app.example.test/dashboard", { target: "_self" }), here)).toBe(
      "https://app.example.test/dashboard"
    );
  });

  it("leaves another site, a mail link and a new tab alone", () => {
    expect(fullLoadTarget(plain, link("https://example.org/"), here)).toBeNull();
    expect(fullLoadTarget(plain, link("mailto:hello@example.test"), here)).toBeNull();
    expect(fullLoadTarget(plain, link("https://app.example.test/calendar", { target: "_blank" }), here)).toBeNull();
  });

  it("leaves a download alone", () => {
    expect(fullLoadTarget(plain, link("https://app.example.test/api/account/export", { download: true }), here)).toBeNull();
  });

  it("leaves a jump within the open page alone", () => {
    expect(fullLoadTarget(plain, link("https://app.example.test/dashboard?tab=1#prayer"), here)).toBeNull();
  });

  it("leaves a modified, non-primary or already-handled click alone", () => {
    const to = link("https://app.example.test/calendar");
    for (const change of [
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
      { defaultPrevented: true },
    ]) {
      expect(fullLoadTarget({ ...plain, ...change }, to, here), JSON.stringify(change)).toBeNull();
    }
  });

  it("leaves an address it cannot read alone", () => {
    expect(fullLoadTarget(plain, link("not a url"), here)).toBeNull();
  });
});

describe("CHECK_INTERVAL_MS", () => {
  it("is ten minutes", () => {
    expect(CHECK_INTERVAL_MS).toBe(600_000);
  });
});
