import { Fragment, type ReactNode } from "react";

import { celebrationSections, isThisWeek, type CelebrationWhen } from "@/shared/celebrations";
import { RowGroup } from "@/ui/Row";
import { Segmented } from "@/ui/Segmented";
import { Empty } from "@/ui/States";

const FILTERS: { value: CelebrationWhen; label: string }[] = [
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "all", label: "All" },
];

const EMPTY_LINK: Partial<Record<CelebrationWhen, { when: CelebrationWhen; label: string }>> = {
  week: { when: "month", label: "Show this month" },
  month: { when: "all", label: "Show all" },
};

const EMPTY_SUFFIX: Record<CelebrationWhen, string> = {
  week: "this week.",
  month: "this month.",
  all: "on record yet.",
};

/** The This week / This month / All filter and the rows it selects, for rows that recur on a date. */
export function CelebrationList<T extends { key: string; month: number; day: number }>({
  noun,
  entries,
  when,
  today,
  onChangeWhen,
  renderRow,
}: {
  /** Plural, lower case: "birthdays" */
  noun: string;
  entries: readonly T[];
  when: CelebrationWhen;
  today: Date;
  onChangeWhen: (when: CelebrationWhen) => void;
  /** `soon` is true only where a row itself has to say a date is close: the other filters' headings already do. */
  renderRow: (entry: T, soon: boolean) => ReactNode;
}) {
  const sections = celebrationSections(entries, when, today);
  const emptyLink = EMPTY_LINK[when];
  return (
    <>
      <Segmented options={FILTERS} value={when} onChange={onChangeWhen} />
      {sections.length === 0 ? (
        <Empty
          message={`No ${noun} ${EMPTY_SUFFIX[when]}`}
          action={emptyLink ? { label: emptyLink.label, onPress: () => onChangeWhen(emptyLink.when) } : undefined}
        />
      ) : null}
      {sections.map((section) => (
        <RowGroup key={section.label} title={section.label}>
          {section.entries.map((entry) => (
            <Fragment key={entry.key}>
              {renderRow(entry, when === "all" && isThisWeek(entry.month, entry.day, today))}
            </Fragment>
          ))}
        </RowGroup>
      ))}
    </>
  );
}
