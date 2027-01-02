/** What `npm run measure:pages` does inside the app: opens each page again and again and times it. */

export type MeasuredKind = "page" | "edit" | "add";
export type MeasuredPage = { name: string; kind: MeasuredKind; href: string };

/** `ms` is null when the page was still loading after the wait. */
export type Opening = { ms: number | null; requests: number };
export type PageResult = MeasuredPage & {
  first: Opening;
  /** The median of the later openings. */
  again: Opening;
};

export type Phone = {
  push: (href: string) => void;
  /** Returns to the page the run starts from, and ends once that page shows. */
  back: () => Promise<void>;
  /** Changes with every page shown. */
  shown: () => string | undefined;
  /** First loads under way, requests made so far, and whether all of those were answered. */
  loading: () => number;
  requests: () => number;
  quiet: () => boolean;
  now: () => number;
  frame: () => Promise<void>;
  wait: (ms: number) => Promise<void>;
};

const GIVE_UP_MS = 20_000;
/** A page may start a second read once the first has landed, so it counts as loaded only after this many still frames. */
const STILL_FRAMES = 3;
/** The slide in or out, and the rows that draw after it. */
const REST_MS = 700;

export function median(values: readonly (number | null)[]): number | null {
  const sorted = values.filter((value) => value !== null).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Waits for `done` to hold for several frames in a row, and returns when it first did. */
async function when(phone: Phone, done: () => boolean, giveUpMs = GIVE_UP_MS): Promise<number | null> {
  const started = phone.now();
  let since: number | null = null;
  let still = 0;
  while (phone.now() - started < giveUpMs) {
    await phone.frame();
    if (!done()) {
      since = null;
      still = 0;
      continue;
    }
    since ??= phone.now();
    still += 1;
    if (still === STILL_FRAMES) return since;
  }
  return null;
}

/** Opens a page, times it until its content is drawn, counts what it asked for, and goes back. */
export async function openOnce(phone: Phone, href: string): Promise<Opening> {
  const from = phone.shown();
  const asked = phone.requests();
  const started = phone.now();
  phone.push(href);
  const drawn = await when(phone, () => phone.shown() !== from && phone.loading() === 0);
  await when(phone, phone.quiet);
  await phone.wait(REST_MS);
  const requests = phone.requests() - asked;
  await phone.back();
  await phone.wait(REST_MS);
  return { ms: drawn === null ? null : drawn - started, requests };
}

export async function measurePages(phone: Phone, pages: readonly MeasuredPage[], times = 5): Promise<PageResult[]> {
  const results: PageResult[] = [];
  for (const page of pages) {
    const first = await openOnce(phone, page.href);
    const later: Opening[] = [];
    for (let i = 0; i < times; i += 1) later.push(await openOnce(phone, page.href));
    results.push({
      ...page,
      first,
      again: { ms: median(later.map((o) => o.ms)), requests: median(later.map((o) => o.requests)) ?? 0 },
    });
  }
  return results;
}

/** Opens `count` pages in turn, for the memory the app holds after them. */
export async function openMany(phone: Phone, hrefs: readonly string[], count: number): Promise<void> {
  for (let i = 0; hrefs.length > 0 && i < count; i += 1) await openOnce(phone, hrefs[i % hrefs.length]);
}
