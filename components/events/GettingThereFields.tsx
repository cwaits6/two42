"use client";

import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ErrorState } from "@/components/states/ErrorState";
import {
  ACCESSIBILITY_LABEL,
  chosenContact,
  CONTACT_LABEL,
  contactItems,
  ENTRANCE_LABEL,
  EVERY_DATE_LINE,
  NO_CONTACT,
  NO_CONTACT_VALUE,
  PARKING_LABEL,
  type ContactPerson,
} from "@/lib/events/gettingThere";
import type { GettingThereDraft } from "./gettingThereDraft";

const TEXTS = [
  { key: "parking", label: PARKING_LABEL },
  { key: "entrance", label: ENTRANCE_LABEL },
  { key: "accessibility", label: ACCESSIBILITY_LABEL },
] as const;

export function GettingThereFields({
  value,
  onChange,
  choices,
  repeats,
}: {
  value: GettingThereDraft;
  onChange: (next: GettingThereDraft) => void;
  /** The event's hosts; null when they couldn't be read, and then a save leaves the contact as it is. */
  choices: ContactPerson[] | null;
  /** The event repeats, so the form says the four are saved for every date. */
  repeats: boolean;
}) {
  const items = contactItems(choices ?? []);
  const chosen = chosenContact(value.contactId, choices ?? []) ?? NO_CONTACT_VALUE;
  const fields = (
    <>
      {TEXTS.map(({ key, label }) => (
        <div key={key} className="space-y-2">
          <Label htmlFor={key} className="text-lg">{label}</Label>
          <Textarea
            id={key}
            rows={2}
            className="text-lg"
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
          />
        </div>
      ))}
      <div className="space-y-2">
        <Label htmlFor="contact_profile_id" className="text-lg">{CONTACT_LABEL}</Label>
        {choices ? (
          <Select
            items={items}
            value={chosen}
            onValueChange={(next) => onChange({ ...value, contactId: !next || next === NO_CONTACT_VALUE ? null : next })}
          >
            <SelectTrigger id="contact_profile_id" className="min-h-12 w-full text-lg">
              <SelectValue>{items.find((item) => item.value === chosen)?.label ?? NO_CONTACT}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <ErrorState thing="the hosts to choose from" className="py-8" />
        )}
      </div>
    </>
  );
  if (!repeats) return fields;
  // Boxed, so the line is read as about these four and not the fields above them.
  return (
    <div className="space-y-6 rounded-2xl border border-border bg-background p-4">
      {fields}
      <p className="text-base text-muted-foreground">{EVERY_DATE_LINE}</p>
    </div>
  );
}
