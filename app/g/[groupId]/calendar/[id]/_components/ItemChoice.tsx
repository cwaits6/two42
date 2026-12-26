"use client";

import { useId } from "react";

interface ItemChoiceProps<T extends string> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** One of a few options, each a whole row to tap. */
export function ItemChoice<T extends string>({ label, options, value, onChange, disabled = false }: ItemChoiceProps<T>) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={`${id}-label`} className="space-y-2">
      <p id={`${id}-label`} className="font-medium text-foreground">
        {label}
      </p>
      <div className="grid gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-input bg-card px-3 py-2 text-foreground has-checked:border-primary has-checked:bg-brand-bg-light has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-50"
          >
            <input
              type="radio"
              name={id}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
              disabled={disabled}
              className="size-5 shrink-0 accent-primary outline-none"
            />
            <span className="min-w-0 break-words">{option.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
