import type { SupabaseClient } from "@supabase/supabase-js";

import type { HiddenPerson } from "./hiddenPeople";
import { HIDDEN_RPC, hiddenRpc } from "./testing/hiddenPeopleRpc";

// A stand-in Supabase client for unit tests: it records each statement as it is awaited, in order,
// and answers it from the test's own function.

export type Result = { data: unknown; error: { code?: string; message?: string } | null };

export type Statement = {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete" | "rpc";
  /** The row or rows written, or an RPC's arguments. */
  values?: unknown;
  /** An upsert's options, such as its conflict target. */
  options?: unknown;
  /** Columns read, or returned from a write. */
  columns?: string;
  /** Each filter and modifier in the order it was applied, e.g. ["eq", "org_id", "o1"]. */
  filters: unknown[][];
};

export const ok = (data: unknown): Result => ({ data, error: null });
export const failed = (code = "XX000"): Result => ({ data: null, error: { code, message: "boom" } });

/** `hidden` answers hidden_group_people(), which is not recorded; nobody is hidden unless a test says so. */
export function recordingClient(answer: (statement: Statement) => Result, hidden?: HiddenPerson[] | Result) {
  const statements: Statement[] = [];
  const builder = (statement: Statement): unknown =>
    new Proxy(
      {},
      {
        get: (_, key: string) => {
          if (key === "then") {
            return (resolve: (result: Result) => void, reject: (error: unknown) => void) => {
              statements.push(statement);
              try {
                resolve(answer(statement));
              } catch (error) {
                reject(error);
              }
            };
          }
          if (key === "select") {
            return (columns: string) => builder({ ...statement, columns });
          }
          if (key === "insert" || key === "update" || key === "upsert" || key === "delete") {
            return (values?: unknown, options?: unknown) =>
              builder({ ...statement, op: key, ...(values !== undefined && { values }), ...(options !== undefined && { options }) });
          }
          return (...args: unknown[]) => builder({ ...statement, filters: [...statement.filters, [key, ...args]] });
        },
      },
    );
  const client = {
    from: (table: string) => builder({ table, op: "select", filters: [] }),
    rpc: (name: string, values?: unknown) =>
      name === HIDDEN_RPC ? hiddenRpc(hidden) : builder({ table: name, op: "rpc", values, filters: [] }),
  } as unknown as SupabaseClient;
  return { client, statements };
}

/**
 * The same client for reads that page until an empty page: a list answered to a `.range(from, to)`
 * read is cut to that window, as the API would, so an answer need not page itself.
 */
export function pagingClient(answer: (statement: Statement) => Result, hidden?: HiddenPerson[] | Result) {
  return recordingClient((statement) => {
    const result = answer(statement);
    const range = statement.filters.find(([method]) => method === "range");
    if (!range || !Array.isArray(result.data)) return result;
    return { ...result, data: result.data.slice(range[1] as number, (range[2] as number) + 1) };
  }, hidden);
}

/** Whether a statement carries this filter, e.g. has(statement, "eq", "org_id", "o1"). */
export function has(statement: Statement, ...filter: unknown[]): boolean {
  return statement.filters.some((applied) => JSON.stringify(applied) === JSON.stringify(filter));
}
