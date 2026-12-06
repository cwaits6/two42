// Copied from lib/supperClub/shuffle.ts in the web app; keep the two in step.
// Holds only the members the app uses.
export const SUPPER_FORMATS = ["same_table_one_host", "same_table_rotating", "new_tables"] as const;
export type SupperFormat = (typeof SUPPER_FORMATS)[number];
