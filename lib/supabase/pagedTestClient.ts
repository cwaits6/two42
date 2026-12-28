import { PAGE_SIZE } from "@/lib/supabase/fetchAll";

type Call = [method: string, ...args: unknown[]];
type Failure = { error: { code: string; message: string } };

export interface PagedRead {
  table: string;
  calls: Call[];
}

/** What a table answers: its rows, a failure, or either chosen from the calls the read was built from. */
export type PagedTable = unknown[] | Failure | ((calls: Call[]) => unknown[] | Failure);

/** The columns a read was ordered by, in order. */
export function orderOf(read: PagedRead): unknown[] {
  return read.calls.filter(([method]) => method === "order").map(([, column]) => column);
}

/** Whether a read carries `.eq(column, value)`. */
export function hasEq(read: PagedRead, column: string, value: unknown): boolean {
  return read.calls.some(([method, c, v]) => method === "eq" && c === column && v === value);
}

/**
 * A Supabase client for tests whose list reads answer the way the API does:
 * cut to the `.range()` window, and to the API's row limit when a read asks
 * for no window, so a read that does not page comes back short. Every other
 * builder method chains. `single`/`maybeSingle` answer the table's row in
 * `singles`, or fails when that is a failure; `rpc` answers from `rpcs`. Each `from()` is kept in `reads`.
 */
export function pagedTestClient({
  tables = {},
  singles = {},
  rpcs = {},
}: {
  tables?: Record<string, PagedTable>;
  singles?: Record<string, unknown>;
  rpcs?: Record<string, unknown>;
}) {
  const reads: PagedRead[] = [];
  const builder = (table: string, answer: PagedTable | undefined, single: unknown, scalar = false) => {
    const calls: Call[] = [];
    reads.push({ table, calls });
    let window: [number, number] = [0, PAGE_SIZE - 1];
    const list = () => {
      const rows = typeof answer === "function" ? answer(calls) : (answer ?? []);
      return Array.isArray(rows)
        ? { data: rows.slice(window[0], window[1] + 1), error: null }
        : { data: null, error: rows.error };
    };
    const failed = (single as Partial<Failure> | null | undefined)?.error;
    const one = async () => (failed ? { data: null, error: failed } : { data: single ?? null, error: null });
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_, method: string) {
          if (method === "then") {
            return (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
              Promise.resolve(scalar ? one() : list()).then(resolve, reject);
          }
          if (method === "single" || method === "maybeSingle") return one;
          return (...args: unknown[]) => {
            calls.push([method, ...args]);
            if (method === "range") window = [args[0] as number, args[1] as number];
            return chain;
          };
        },
      },
    );
    return chain;
  };
  const client = {
    from: (table: string) => builder(table, tables[table], singles[table]),
    // A function with rows in `tables` is a list read; any other answers its one value.
    rpc: (fn: string) => builder(fn, tables[fn], rpcs[fn], !(fn in tables)),
  };
  return { client, reads, readsOf: (table: string) => reads.filter((r) => r.table === table) };
}

/** `count` rows, each built from its index. */
export function rowsOf<T>(count: number, row: (index: number) => T): T[] {
  return Array.from({ length: count }, (_, i) => row(i));
}
