/**
 * The rows as the database API returns them: with the columns a select names
 * and no others, so a column left out of a read is missing in the test too.
 */
export function selected<T extends object>(rows: readonly T[], columns: string): T[] {
  const names = columns.split(",").map((name) => name.trim());
  return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => names.includes(name))) as T);
}
