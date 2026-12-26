"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { MonthSelect } from "@/components/profile/MonthSelect";
import {
  DAY_LABEL,
  MONTH_LABEL,
  YEAR_LABEL,
  type MemberSinceErrors,
  type MemberSinceParts,
} from "@/lib/directory/memberSince";

/**
 * Month, optional day and year of one Member since. Each field's id is
 * `idPrefix` plus "month", "day" or "year". Choosing "No date" blanks all three.
 */
export function MemberSinceFields({
  idPrefix,
  parts,
  onChange,
  errors,
  disabled = false,
}: {
  idPrefix: string;
  parts: MemberSinceParts;
  onChange: (parts: MemberSinceParts) => void;
  errors: MemberSinceErrors;
  disabled?: boolean;
}) {
  const id = (field: keyof MemberSinceParts) => `${idPrefix}${field}`;
  return (
    <>
      <div className="grid grid-cols-[1.5fr_1.2fr_1fr] gap-3">
        <div className="flex flex-col justify-between gap-2">
          <Label htmlFor={id("month")} className="text-base">
            {MONTH_LABEL}
          </Label>
          <MonthSelect
            id={id("month")}
            value={parts.month}
            onChange={(month) => onChange(month ? { ...parts, month } : { month: "", day: "", year: "" })}
            error={errors.month}
            disabled={disabled}
          />
        </div>
        <div className="flex flex-col justify-between gap-2">
          <Label htmlFor={id("day")} className="text-base">
            {DAY_LABEL}
          </Label>
          <Input
            id={id("day")}
            type="number"
            min="1"
            max="31"
            value={parts.day}
            onChange={(e) => onChange({ ...parts, day: e.target.value })}
            disabled={disabled}
            className="py-5 text-base"
            {...invalidFieldProps(id("day"), errors.day)}
          />
        </div>
        <div className="flex flex-col justify-between gap-2">
          <Label htmlFor={id("year")} className="text-base">
            {YEAR_LABEL}
          </Label>
          <Input
            id={id("year")}
            type="number"
            min="1900"
            value={parts.year}
            onChange={(e) => onChange({ ...parts, year: e.target.value })}
            disabled={disabled}
            className="py-5 text-base"
            {...invalidFieldProps(id("year"), errors.year)}
          />
        </div>
      </div>
      <FieldError fieldId={id("month")} message={errors.month} />
      <FieldError fieldId={id("day")} message={errors.day} />
      <FieldError fieldId={id("year")} message={errors.year} />
    </>
  );
}
