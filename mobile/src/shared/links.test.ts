import { isMemberPath, linkTarget, servingTokenTeam } from "./links";

const WEB = "https://app.two42.io";
const SCHEMES = ["two42"];
const G = "c0000000-0000-4000-8000-00000000000a";
const E = "e0000000-0000-4000-8000-000000000001";
const T = "b0000000-0000-4000-8000-000000000001";
const TOKEN = "6d4ee000-0000-4000-8000-000000000003";

const target = (url: string) => linkTarget(url, WEB, SCHEMES);

describe("linkTarget", () => {
  it.each([
    [`${WEB}/join/${TOKEN}`, `/join/${TOKEN}`],
    [`${WEB}/join/family/${TOKEN}`, `/join/family/${TOKEN}`],
    [`${WEB}/join/family/${TOKEN}/`, `/join/family/${TOKEN}`],
    [`${WEB}/setup-account?token=abc123`, "/setup-account?token=abc123"],
    [`${WEB}/g/${G}/calendar/${E}`, `/g/${G}/calendar/${E}`],
    [`${WEB}/g/${G}/calendar/${E}?occurrence=2026-12-06T18%3A00%3A00.000Z`, `/g/${G}/calendar/${E}?occurrence=2026-12-06T18%3A00%3A00.000Z`],
    [`${WEB}/g/${G}/announcements`, `/g/${G}/announcements`],
    [`${WEB}/g/${G}/announcements#${E}`, `/g/${G}/announcements/${E}`],
    [`${WEB}/g/${G}/announcements#not-an-id`, `/g/${G}/announcements`],
    [`${WEB}/g/${G}/calendar/${E}?reply=maybe`, `/g/${G}/calendar/${E}?reply=maybe`],
    [`${WEB}/g/${G}/calendar/${E}?for=${T}`, `/g/${G}/calendar/${E}?for=${T}`],
    [`${WEB}/g/${G}/serving/${T}`, `/serving-link?group=${G}&team=${T}`],
    [`${WEB}/serving/go?token=abc.def`, "/serving-link?token=abc.def"],
    [`https://APP.two42.io/join/${TOKEN}`, `/join/${TOKEN}`],
  ])("opens %s in the app at %s", (url, path) => {
    expect(target(url)).toEqual({ kind: "app", path });
  });

  it.each([
    [`${WEB}/g/${G}/calendar`],
    [`${WEB}/g/${G}/calendar/new`],
    [`${WEB}/g/${G}/calendar/${E}/edit`],
    [`${WEB}/g/not-a-group/calendar/${E}`],
    [`${WEB}/g/${G}/prayer`],
    [`${WEB}/g/${G}/serving/${T}/extra`],
    [`${WEB}/join`],
    [`${WEB}/link-account/${TOKEN}`],
    [`${WEB}/`],
  ])("opens %s on the web", (url) => {
    const found = target(url);
    expect(found.kind).toBe("web");
    expect(url.endsWith(found.kind === "web" ? found.path : "missing")).toBe(true);
  });

  it("keeps the query and fragment of a web page", () => {
    expect(target(`${WEB}/g/${G}/prayer?x=1#y`)).toEqual({ kind: "web", path: `/g/${G}/prayer?x=1#y` });
  });

  it("maps the app's own scheme the same way", () => {
    expect(target(`two42://join/${TOKEN}`)).toEqual({ kind: "app", path: `/join/${TOKEN}` });
    expect(target(`two42://setup-account?token=x`)).toEqual({ kind: "app", path: "/setup-account?token=x" });
    expect(target(`two42://serving/go?token=x`)).toEqual({ kind: "app", path: "/serving-link?token=x" });
  });

  it.each([
    ["the app's auth return link", "two42://auth/callback?code=abc"],
    ["another scheme path", "two42://g/x/prayer"],
    ["another host", `https://two42.io/join/${TOKEN}`],
    ["a foreign host", `https://example.com/join/${TOKEN}`],
    ["a development build's link", "exp+two42://expo-development-client/?url=http%3A%2F%2F10.0.0.1%3A8081"],
    ["the development variant's scheme", `two42-dev://join/${TOKEN}`],
    ["a plain path", `/join/${TOKEN}`],
  ])("leaves %s to the router", (_name, url) => {
    expect(target(url)).toEqual({ kind: "pass" });
  });
});

describe("isMemberPath", () => {
  it("marks only the group screens", () => {
    expect(isMemberPath(`/g/${G}/calendar/${E}`)).toBe(true);
    expect(isMemberPath(`/join/${TOKEN}`)).toBe(false);
    expect(isMemberPath("/serving-link?token=x")).toBe(false);
  });
});

describe("servingTokenTeam", () => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

  it("reads the team from a signed link's payload", () => {
    const token = `${encode({ v: 1, a: "signup", g: T, d: "2026-12-13", p: G, exp: 1900000000 })}.signature`;
    expect(servingTokenTeam(token)).toBe(T);
  });

  it.each([
    ["no payload", ".sig"],
    ["a payload that is not JSON", "bm90IGpzb24.sig"],
    ["a team that is not an id", `${encode({ g: "team" })}.sig`],
    ["characters outside base64url", "a+b/c.sig"],
  ])("reads nothing from %s", (_name, token) => {
    expect(servingTokenTeam(token)).toBeNull();
  });
});
