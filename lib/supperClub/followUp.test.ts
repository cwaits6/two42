import { beforeEach, describe, expect, it, vi } from "vitest";

const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after }));

import { answerThenFollowUp } from "./followUp";

const result = { sent: 2, failed: 0 };

beforeEach(() => {
  after.mockReset();
});

async function runAfter() {
  expect(after).toHaveBeenCalledTimes(1);
  await (after.mock.calls[0][0] as () => Promise<void>)();
}

describe("answerThenFollowUp", () => {
  it("answers with the result before the receipts are read", () => {
    const followUp = vi.fn(async () => {});
    const onFailed = vi.fn();

    expect(answerThenFollowUp({ result, followUp }, onFailed)).toBe(result);
    expect(followUp).not.toHaveBeenCalled();
  });

  it("reads the receipts once, after the answer", async () => {
    const followUp = vi.fn(async () => {});
    const onFailed = vi.fn();
    answerThenFollowUp({ result, followUp }, onFailed);

    await runAfter();

    expect(followUp).toHaveBeenCalledTimes(1);
    expect(onFailed).not.toHaveBeenCalled();
  });

  it("hands a failed read to the caller's logger and does not throw", async () => {
    const failure = new Error("receipts");
    const followUp = vi.fn(async () => {
      throw failure;
    });
    const onFailed = vi.fn();
    answerThenFollowUp({ result, followUp }, onFailed);

    await expect(runAfter()).resolves.toBeUndefined();

    expect(onFailed).toHaveBeenCalledWith(failure);
  });
});
