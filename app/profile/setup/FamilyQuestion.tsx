"use client";

import { Segmented } from "@/components/ui/segmented";
import {
  RELATIONSHIPS,
  SETUP_HEADING,
  SETUP_HELP,
  showsAsLine,
  toggleChoice,
  type FamilyChoices,
  type FamilyGender,
  type QuestionHousehold,
} from "@/lib/family/links";

/** Asks, on the Household step, which of the people found are the person's parents or children. */
export function FamilyQuestion({
  households,
  choices,
  onChange,
  gender,
}: {
  households: readonly QuestionHousehold[];
  choices: FamilyChoices;
  onChange: (choices: FamilyChoices) => void;
  gender: FamilyGender;
}) {
  if (households.length === 0) return null;
  return (
    <section aria-labelledby="family-question" className="space-y-4">
      <div>
        <h3 id="family-question" className="text-xl">
          {SETUP_HEADING}
        </h3>
        <p className="text-base text-muted-foreground">{SETUP_HELP}</p>
      </div>
      {households.map((household) => {
        const showsAs = household.people.some((person) => choices[person.id] === "parent");
        return (
          <div key={household.id} className="space-y-3">
            {household.name && <h4 className="text-lg font-semibold">{household.name}</h4>}
            <ul className="space-y-3">
              {household.people.map((person) => (
                <li
                  key={person.id}
                  className="flex flex-col gap-2 rounded-lg border border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="min-w-0 break-words text-base font-medium">{person.name}</span>
                  <Segmented
                    multiple
                    label={person.name}
                    options={RELATIONSHIPS}
                    value={choices[person.id] ? [choices[person.id]] : []}
                    onChange={(next) => {
                      const tapped = next.find((side) => side !== choices[person.id]) ?? choices[person.id];
                      onChange(toggleChoice(choices, person.id, tapped));
                    }}
                    className="shrink-0"
                  />
                </li>
              ))}
            </ul>
            {/* Always takes its room, so no choice moves between two taps. */}
            <p aria-hidden={!showsAs} className={`text-base text-foreground ${showsAs ? "" : "invisible"}`}>
              {showsAsLine(gender)}
            </p>
          </div>
        );
      })}
    </section>
  );
}
