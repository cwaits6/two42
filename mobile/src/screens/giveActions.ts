import * as Clipboard from "expo-clipboard";
import { Linking, Platform } from "react-native";

import { logWarn } from "@/log";
import { methodHref, venmoAppHref, venmoWebPayHref, type ResolvedMethod } from "@/shared/givingMethods";

const ROUTE = "/g/[groupId]/group/give";

export type Opened = "opened" | "not-opened";

async function open(url: string, step: string): Promise<Opened> {
  try {
    await Linking.openURL(url);
    return "opened";
  } catch (error) {
    // The link holds a handle and an amount, so only the step is logged.
    logWarn("Payment link could not be opened", error, { route: ROUTE, step });
    return "not-opened";
  }
}

/**
 * Opens the payment in the Venmo app. "not-opened" when the app isn't on the
 * phone or refused the link. `amount` must come from parseGiveAmount.
 */
export async function openVenmo(handle: string, fundName: string, amount: string | null): Promise<Opened> {
  const link = venmoAppHref(handle, fundName, amount);
  // Android matches the whole link: a Venmo that takes only its payment links would not answer to a bare scheme.
  const installed = await Linking.canOpenURL(Platform.OS === "android" ? link : "venmo://").catch(() => false);
  if (!installed) return "not-opened";
  return open(link, "venmo");
}

/** Venmo's web payment page, for a phone without the app. `amount` must come from parseGiveAmount. */
export function openVenmoWebsite(handle: string, fundName: string, amount: string | null): Promise<Opened> {
  return open(venmoWebPayHref(handle, fundName, amount), "venmo-web");
}

/** Opens PayPal or Cash App at the recipient; iOS hands the link to the installed app, or to the browser. */
export async function openMethodLink({ meta, handle }: ResolvedMethod): Promise<Opened> {
  const href = methodHref(meta.key, handle);
  return href ? open(href, meta.key) : "not-opened";
}

/** Copies the account to the clipboard; false when the phone refused. */
export async function copyHandle(handle: string): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(handle);
  } catch (error) {
    logWarn("Payment account could not be copied", error, { route: ROUTE, step: "clipboard" });
    return false;
  }
}
