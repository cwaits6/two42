"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FamilyAvatar } from "@/components/family/FamilyPersonPicker";
import type { FamilyRow } from "@/lib/family/links";
import type { FamilyRead } from "@/lib/family/reads";
import { displayName } from "@/lib/names";
import { logError } from "@/lib/log";

/** One person of a family, with what they are or what is awaited, and the row's actions. */
export function FamilyRowItem({
  row,
  title,
  lines,
  children,
}: {
  row: FamilyRow;
  /** What the row says; the person's name when left out. */
  title?: string;
  lines?: (string | null)[];
  children: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <FamilyAvatar person={row} />
        <div className="min-w-0">
          <p className="break-words text-base font-semibold">{title ?? displayName(row)}</p>
          {lines?.map((line) => line && (
            <p key={line} className="text-base text-muted-foreground">
              {line}
            </p>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-3">{children}</div>
    </li>
  );
}

/**
 * Reads a family list in the browser and reads it again after each action. The
 * last rows stay on screen while a new read is on its way. A change of
 * `rereadFor` reads it again too.
 */
export function useFamilyRows(read: () => Promise<FamilyRead<FamilyRow[]>>, rereadFor?: unknown) {
  const [state, setState] = useState<{ rows: FamilyRow[] | null; failed: boolean }>({ rows: null, failed: false });

  // Only the latest read lands: an older one may answer last with rows since changed.
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const turn = ++latest.current;
    const { data, error } = await read();
    if (turn !== latest.current) return;
    if (error) logError("Failed to load the family links", error);
    setState((prev) => (data ? { rows: data, failed: false } : { rows: prev.rows, failed: true }));
  }, [read]);

  useEffect(() => {
    void reload();
  }, [reload, rereadFor]);

  return { ...state, reload };
}
