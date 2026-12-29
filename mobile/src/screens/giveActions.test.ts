import * as Clipboard from "expo-clipboard";
import { Linking, Platform } from "react-native";

import { PAYMENT_METHODS, parseGiveAmount, venmoAppHref } from "@/shared/givingMethods";

import { copyHandle, openMethodLink, openVenmo, openVenmoWebsite } from "./giveActions";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));

const canOpen = jest.spyOn(Linking, "canOpenURL");
const openURL = jest.spyOn(Linking, "openURL");
const setString = jest.mocked(Clipboard.setStringAsync);

beforeEach(() => {
  jest.clearAllMocks();
  canOpen.mockResolvedValue(true);
  openURL.mockResolvedValue(undefined);
  setString.mockResolvedValue(true);
});

describe("openVenmo", () => {
  it("opens the payment in the Venmo app with the recipient, the amount and the fund as the note", async () => {
    expect(await openVenmo("@linda-park", "Benevolence Fund", "25.50")).toBe("opened");
    expect(canOpen).toHaveBeenCalledWith("venmo://");
    expect(openURL).toHaveBeenCalledWith("venmo://paycharge?txn=pay&recipients=linda-park&amount=25.50&note=Benevolence%20Fund");
  });

  it("asks Android about the payment link itself, which is what Venmo's filter is matched against", async () => {
    const os = jest.replaceProperty(Platform, "OS", "android");
    const link = "venmo://paycharge?txn=pay&recipients=linda-park&note=Meals";
    expect(await openVenmo("@linda-park", "Meals", null)).toBe("opened");
    expect(canOpen.mock.calls).toEqual([[link]]);
    expect(openURL.mock.calls).toEqual([[link]]);
    os.restore();
  });

  it("leaves the amount out when none was typed", async () => {
    await openVenmo("linda-park", "Coffee & Tea", null);
    expect(openURL).toHaveBeenCalledWith("venmo://paycharge?txn=pay&recipients=linda-park&note=Coffee%20%26%20Tea");
  });

  it("opens nothing when Venmo isn't on the phone", async () => {
    canOpen.mockResolvedValue(false);
    expect(await openVenmo("@linda-park", "Benevolence Fund", null)).toBe("not-opened");
    expect(openURL).not.toHaveBeenCalled();
  });

  it("says so when the phone can't answer or the app refuses the link", async () => {
    canOpen.mockRejectedValueOnce(new Error("no"));
    expect(await openVenmo("@linda-park", "Benevolence Fund", null)).toBe("not-opened");
    openURL.mockRejectedValueOnce(new Error("no"));
    expect(await openVenmo("@linda-park", "Benevolence Fund", null)).toBe("not-opened");
  });
});

describe("the Venmo app link", () => {
  it("is built from a checked amount only", () => {
    const parsed = parseGiveAmount("$1,250");
    expect(parsed).toEqual({ ok: true, amount: "1250.00" });
    expect(venmoAppHref("@linda-park", "Fund", "1250.00")).toBe(
      "venmo://paycharge?txn=pay&recipients=linda-park&amount=1250.00&note=Fund",
    );
    expect(parseGiveAmount("25,50").ok).toBe(false);
  });
});

describe("openVenmoWebsite", () => {
  it("opens Venmo's payment page with the same recipient, amount and note", async () => {
    expect(await openVenmoWebsite("@linda-park", "Benevolence Fund", "25.00")).toBe("opened");
    expect(openURL).toHaveBeenCalledWith("https://account.venmo.com/pay?recipients=linda-park&amount=25.00&note=Benevolence%20Fund");
  });
});

describe("openMethodLink", () => {
  const link = (method: "paypal" | "cashapp" | "zelle", handle: string) =>
    openMethodLink({ method, handle, meta: PAYMENT_METHODS[method] });

  it("opens PayPal at the recipient, without doubling the prefix", async () => {
    await link("paypal", "paypal.me/lindapark");
    expect(openURL).toHaveBeenCalledWith("https://paypal.me/lindapark");
  });

  it("opens Cash App at the recipient's cashtag", async () => {
    await link("cashapp", "lindapark");
    expect(openURL).toHaveBeenCalledWith("https://cash.app/%24lindapark");
  });

  it("opens nothing for a method with no link", async () => {
    expect(await link("zelle", "linda@example.test")).toBe("not-opened");
    expect(openURL).not.toHaveBeenCalled();
  });

  it("says so when the link can't be opened", async () => {
    openURL.mockRejectedValueOnce(new Error("no"));
    expect(await link("paypal", "lindapark")).toBe("not-opened");
  });
});

describe("copyHandle", () => {
  it("copies the account as stored", async () => {
    expect(await copyHandle("linda@example.test")).toBe(true);
    expect(setString).toHaveBeenCalledWith("linda@example.test");
  });

  it("is false when the phone refuses", async () => {
    setString.mockResolvedValueOnce(false);
    expect(await copyHandle("555-0105")).toBe(false);
    setString.mockRejectedValueOnce(new Error("no"));
    expect(await copyHandle("555-0105")).toBe(false);
  });
});
