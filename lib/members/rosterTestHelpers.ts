// A stand-in for the church admin's request client on the roster routes: the
// six snapshot reads answer from `tables`, the address read answers from
// `addresses`, the prayer team check from `prayerTeams`, and every write is recorded so a test can assert none ran.

export interface FakeRosterOptions {
  tables?: Record<string, unknown[]>;
  addresses: { data: { profile_id: string; email: string | null }[] | null; error: { code: string } | null };
  /** Rows the church records reads answer with, filtered on the columns they ask by. */
  records?: Record<string, Record<string, unknown>[]>;
  /** Teams is_prayer_team answers true for; an error answers every call with it. */
  prayerTeams?: string[] | { error: { code: string } };
}

export function fakeRosterClient(options: FakeRosterOptions) {
  const writes: string[] = [];
  const client = {
    async rpc(fn: string, args?: { _team_id?: string }) {
      if (fn === "admin_member_emails") return options.addresses;
      if (fn === "is_prayer_team") {
        const teams = options.prayerTeams ?? [];
        return Array.isArray(teams) ? { data: teams.includes(args?._team_id ?? ""), error: null } : { data: null, error: teams.error };
      }
      return { data: null, error: { code: "PGRST202" } };
    },
    from(table: string) {
      const matches: [string, unknown][] = [];
      const records = () =>
        (options.records?.[table] ?? []).filter((row) => matches.every(([column, value]) => row[column] === value));
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => (matches.push([column, value]), chain),
        // Awaited straight away it answers the roster table; a paged read ranges over the filtered records.
        order: () => ({
          then: (resolve: (value: unknown) => void) => resolve({ data: options.tables?.[table] ?? [], error: null }),
          range: async (from: number, to: number) => ({ data: records().slice(from, to + 1), error: null }),
        }),
        maybeSingle: async () => ({ data: records()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ data: records(), error: null }),
        insert: () => (writes.push(`insert ${table}`), chain),
        update: () => (writes.push(`update ${table}`), chain),
        delete: () => (writes.push(`delete ${table}`), chain),
      };
      return chain;
    },
  };
  return { client, writes };
}

/** One household of one person who hides their email. */
export const HIDDEN_ROSTER = {
  profiles: [
    {
      id: "p1",
      role: "member",
      relationship: "primary",
      first_name: "Chloe",
      last_name: "Mockingham",
      preferred_name: null,
      phone_mobile: null,
      phone_home: null,
      phone_work: null,
      birth_month: null,
      birth_day: null,
      birth_year: null,
      address_line1: null,
      address_line2: null,
      city: null,
      state: null,
      postal_code: null,
      occupation: null,
      employer: null,
      family_id: "f1",
      is_unlisted: false,
      email_announcements: true,
      hide_email: true,
    },
  ],
  family_units: [
    { id: "f1", family_name: "Mockingham", anniversary_month: null, anniversary_day: null, anniversary_year: null },
  ],
};

export const HIDDEN_ADDRESS = { profile_id: "p1", email: "chloe@example.test" };
