import { createMeasure } from "./measure";

it("counts first loads until each has ended, once each", () => {
  const measure = createMeasure(true);
  const end = [measure.firstLoad("The list"), measure.firstLoad()];
  expect(measure.loading()).toBe(2);
  expect(measure.stillLoading()).toEqual(["The list", "A read"]);
  end[0]();
  end[0]();
  expect(measure.loading()).toBe(1);
  end[1]();
  expect(measure.loading()).toBe(0);
});

it("counts and delays requests, wrapping fetch once", async () => {
  jest.useFakeTimers();
  const real = jest.fn(async () => "answer" as unknown as Response);
  const scope = { fetch: real as unknown as typeof fetch };
  const measure = createMeasure(true);
  measure.watchRequests(scope, 60);
  measure.watchRequests(scope, 60);
  const asked = scope.fetch("https://a.test");
  expect(measure.requests()).toBe(1);
  expect(measure.quiet()).toBe(false);
  await jest.advanceTimersByTimeAsync(59);
  expect(real).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  await expect(asked).resolves.toBe("answer");
  expect(measure.quiet()).toBe(true);
  jest.useRealTimers();
});

it("does nothing in every other build", () => {
  const measure = createMeasure(false);
  const fetch = (() => undefined) as unknown as typeof globalThis.fetch;
  const scope = { fetch };
  measure.watchRequests(scope);
  measure.firstLoad();
  expect(scope.fetch).toBe(fetch);
  expect(measure.loading()).toBe(0);
});
