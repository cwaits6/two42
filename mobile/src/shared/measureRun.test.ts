import { measurePages, median, openMany, openOnce, type Phone } from "./measureRun";

/** A phone whose pages load for a set time, on a clock the run moves. */
function fakePhone(loads: (opened: number) => number[]) {
  let now = 0;
  let opened = 0;
  let requests = 0;
  let shown = "start";
  let loaded: [from: number, to: number][] = [];
  const phone: Phone = {
    push: (href) => {
      shown = href;
      let from = now;
      loaded = loads(opened).map((ms) => [from, (from += ms)] as [number, number]);
      requests += loaded.length;
      opened += 1;
    },
    back: async () => void (shown = "start"),
    shown: () => shown,
    loading: () => loaded.filter(([from, to]) => now >= from && now < to).length,
    requests: () => requests,
    quiet: () => loaded.every(([, to]) => now >= to),
    now: () => now,
    frame: async () => void (now += 10),
    wait: async (ms) => void (now += ms),
  };
  return { phone, opened: () => opened, shown: () => shown };
}

it("times a page to its content, a second read that follows the first included", async () => {
  await expect(openOnce(fakePhone(() => [100]).phone, "/a")).resolves.toEqual({ ms: 100, requests: 1 });
  await expect(openOnce(fakePhone(() => [100, 50]).phone, "/a")).resolves.toEqual({ ms: 150, requests: 2 });
  await expect(openOnce(fakePhone(() => []).phone, "/a")).resolves.toEqual({ ms: 10, requests: 0 });
});

it("reports the first opening apart from the median of the later ones", async () => {
  const { phone, opened } = fakePhone((n) => (n === 0 ? [500, 500] : [n * 20]));
  const [result] = await measurePages(phone, [{ name: "Home", kind: "page", href: "/a" }]);
  expect(result).toEqual({ name: "Home", kind: "page", href: "/a", first: { ms: 1000, requests: 2 }, again: { ms: 60, requests: 1 } });
  expect(opened()).toBe(6);
});

it("says a page never finished instead of waiting for ever", async () => {
  await expect(openOnce(fakePhone(() => [1_000_000]).phone, "/a")).resolves.toEqual({ ms: null, requests: 1 });
});

it("opens as many pages as asked, in turn, and ends where it started", async () => {
  const { phone, opened, shown } = fakePhone(() => []);
  await openMany(phone, ["/a", "/b", "/c"], 200);
  expect(opened()).toBe(200);
  expect(shown()).toBe("start");
  await openMany(phone, [], 200);
  expect(opened()).toBe(200);
});

it("finds the middle, leaving out openings that never finished", () => {
  expect(median([3, null, 1, 2])).toBe(2);
  expect(median([1, 2])).toBe(1.5);
  expect(median([null])).toBeNull();
});
