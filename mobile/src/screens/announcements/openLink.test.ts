import { router } from "expo-router";
import { Alert, Linking } from "react-native";

import { logWarn } from "@/log";
import { openAddress, openWeb } from "@/shared/openWeb";

import { openLink } from "./openLink";

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("@/config", () => ({ API_URL: "https://two42.test" }));
jest.mock("@/shared/openWeb", () => ({ openAddress: jest.fn(async () => true), openWeb: jest.fn(async () => undefined) }));

const openURL = jest.spyOn(Linking, "openURL");
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const GROUP = "c0000000-0000-0000-0000-00000000000a";
const EVENT = "e0000000-0000-0000-0000-000000000001";

beforeEach(() => {
  jest.clearAllMocks();
  openURL.mockResolvedValue(undefined);
  jest.mocked(openAddress).mockResolvedValue(true);
});

const opened = () => [openURL, openAddress, openWeb, router.push].flatMap((open) => jest.mocked(open).mock.calls.map(([to]) => to));

it.each([
  ["http://example.test/a", openAddress, "http://example.test/a"],
  ["HTTPS://Example.test/A", openAddress, "https://Example.test/A"],
  ["mailto:a@example.test", openURL, "mailto:a@example.test"],
  ["MAILTO:A@example.test", openURL, "mailto:A@example.test"],
  ["tel:+15550100", openURL, "tel:+15550100"],
  [`https://two42.test/g/${GROUP}/calendar/${EVENT}`, router.push, `/g/${GROUP}/calendar/${EVENT}`],
  ["https://two42.test/privacy", openWeb, "/privacy"],
])("opens %s", async (href, open, to) => {
  await openLink(href, "here");
  expect(open).toHaveBeenCalledWith(to);
  expect(opened()).toHaveLength(1);
  expect(alert).not.toHaveBeenCalled();
});

it.each(["javascript:alert(1)", "ftp://example.test", "example.com", "//example.test", " https://example.test", "two42://x", ""])(
  "opens nothing for %s",
  async (href) => {
    await openLink(href, "here");
    expect(opened()).toEqual([]);
  },
);

it("says which link couldn't be opened, and never logs its address", async () => {
  jest.mocked(openAddress).mockResolvedValue(false);
  await openLink("https://example.test", " the map ");
  expect(alert).toHaveBeenCalledWith("Couldn’t open the map. Try again.");
  openURL.mockRejectedValue(new Error("No app for it"));
  await openLink("tel:5550100", "call us");
  expect(alert).toHaveBeenLastCalledWith("Couldn’t open call us. Try again.");
  expect(JSON.stringify(jest.mocked(logWarn).mock.calls)).not.toContain("5550100");
});
