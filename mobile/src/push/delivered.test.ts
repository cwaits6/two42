import * as Notifications from "expo-notifications";

import { dismissDelivered } from "./delivered";

jest.mock("expo-notifications", () => ({ dismissAllNotificationsAsync: jest.fn(async () => undefined) }));

describe("dismissDelivered", () => {
  it("takes every notification off the phone", async () => {
    await dismissDelivered();
    expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it("never stops a sign-out when the phone refuses", async () => {
    jest.mocked(Notifications.dismissAllNotificationsAsync).mockRejectedValueOnce(new Error("unavailable"));
    await expect(dismissDelivered()).resolves.toBeUndefined();
  });
});
