"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { locationAddress, suggestLocations, type LocationSuggestion } from "@/components/events/locationLookups";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const MIN_QUERY_LENGTH = 3;
const DEBOUNCE_MS = 250;

interface LocationInputProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  name?: string;
}

/**
 * A plain text field with Google's address suggestions under it. The typed
 * text is always the value, so "Room 242" saves as written and the field still
 * works when Google can't be asked; the suggestions only ever add to it.
 */
export function LocationInput({ value, onChange, id, name }: LocationInputProps) {
  const listId = useId();
  const [predictions, setPredictions] = useState<LocationSuggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestEdit = useRef(0);
  const latestRequest = useRef(0);
  // Groups a person's keystrokes and their pick into one billed session.
  const session = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (debounce.current) clearTimeout(debounce.current);
      latestEdit.current += 1;
      latestRequest.current += 1;
    },
    [],
  );

  const open = predictions.length > 0;

  // Also drops any request still on its way, so a late answer can't reopen the list.
  const close = () => {
    if (debounce.current) clearTimeout(debounce.current);
    latestRequest.current += 1;
    setPredictions([]);
    setActiveIndex(-1);
  };

  const fetchPredictions = async (input: string, request: number) => {
    session.current ??= crypto.randomUUID();
    const suggestions = await suggestLocations(input, session.current);
    if (request !== latestRequest.current) return;
    setPredictions(suggestions);
    setActiveIndex(-1);
  };

  const handleType = (next: string) => {
    onChange(next);
    setActiveIndex(-1);
    latestEdit.current += 1;
    if (debounce.current) clearTimeout(debounce.current);
    const request = ++latestRequest.current;
    if (next.trim().length < MIN_QUERY_LENGTH) {
      close();
      return;
    }
    debounce.current = setTimeout(() => fetchPredictions(next, request), DEBOUNCE_MS);
  };

  const pick = async (prediction: LocationSuggestion) => {
    const edit = ++latestEdit.current;
    // Read before it is cleared: the address request ends the session its suggestions used.
    const picked = session.current;
    session.current = null;
    close();
    onChange(prediction.text);
    if (!picked) return;
    const address = await locationAddress(prediction.id, picked);
    // Without one, the suggestion's own text is already in the field, and it is a usable address.
    if (address && edit === latestEdit.current) onChange(address);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => {
        // -1 is the typed text, one stop in the cycle alongside the suggestions.
        const stops = predictions.length + 1;
        return ((current + 1 + step + stops) % stops) - 1;
      });
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      void pick(predictions[activeIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  return (
    <div className="relative">
      <Input
        id={id}
        name={name}
        value={value}
        onChange={(event) => handleType(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={close}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
      />
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md">
          <ul id={listId} role="listbox" aria-label="Suggested addresses">
            {predictions.map((prediction, index) => (
              <li
                key={`${prediction.text}-${index}`}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                // Keeps focus in the field, so its blur doesn't close the list before the click lands.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void pick(prediction)}
                onMouseEnter={() => setActiveIndex(index)}
                className={cn(
                  "flex min-h-12 cursor-pointer flex-col justify-center px-3 py-2",
                  index === activeIndex && "bg-accent text-accent-foreground",
                )}
              >
                <span className="text-base font-medium">{prediction.main}</span>
                {prediction.secondary && (
                  <span className="text-sm text-muted-foreground">{prediction.secondary}</span>
                )}
              </li>
            ))}
          </ul>
          {/* Google's terms require this wherever its suggestions appear without its map. */}
          <p className="border-t border-border px-3 py-1.5 text-right text-sm text-muted-foreground">
            Google Maps
          </p>
        </div>
      )}
    </div>
  );
}
