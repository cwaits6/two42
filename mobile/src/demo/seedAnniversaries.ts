// Hand copy of the anniversary column of supabase/seed.sql's seed_households, checked against it by
// seedAnniversaries.test.ts. Keyed by household id; a household the seed gives no anniversary is absent.
export const DEMO_ANNIVERSARIES: Record<string, { month: number; day: number; year: number }> = {
  "f0000000-0000-0000-0000-000000000001": { month: 6, day: 9, year: 2012 },
  "f0000000-0000-0000-0000-000000000002": { month: 9, day: 20, year: 2015 },
  "f0000000-0000-0000-0000-000000000004": { month: 5, day: 15, year: 2004 },
  "f0000000-0000-0000-0000-000000000005": { month: 10, day: 3, year: 2009 },
  "f0000000-0000-0000-0000-000000000006": { month: 4, day: 22, year: 2011 },
  "f0000000-0000-0000-0000-000000000007": { month: 8, day: 11, year: 2018 },
  "f0000000-0000-0000-0000-000000000009": { month: 2, day: 14, year: 2016 },
  "f0000000-0000-0000-0000-000000000011": { month: 7, day: 31, year: 2010 },
  "f0000000-0000-0000-0000-000000000012": { month: 6, day: 24, year: 1961 },
};
