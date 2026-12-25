import { after } from "next/server";
import type { NotifyResult } from "./emailOutcome";
import type { Notified } from "./notify";

/**
 * The result to answer with now. The receipts of the pushes are read once the
 * caller has the answer, so a phone that refuses late changes no number.
 * `onFailed` logs under the caller's own route.
 */
export function answerThenFollowUp(notified: Notified, onFailed: (err: unknown) => void): NotifyResult {
  after(async () => {
    try {
      await notified.followUp();
    } catch (err) {
      onFailed(err);
    }
  });
  return notified.result;
}
