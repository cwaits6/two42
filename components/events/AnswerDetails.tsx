"use client";

import { useId, useState } from "react";
import { Check } from "lucide-react";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Stepper } from "@/components/ui/stepper";
import { Textarea } from "@/components/ui/textarea";
import {
  ANSWER_REQUIRED,
  FOOD_LABEL,
  FOOD_MAX,
  FOOD_PREFILLED,
  KEEPS_SAVED,
  NO_PERSON_DETAILS,
  NOTE_HELP,
  NOTE_LABEL,
  NOTE_MAX,
  OTHERS_COMING,
  OTHERS_TOO_MANY,
  othersChosen,
  SHORT_ANSWER_MAX,
  type AnswerAsks,
  type DetailsDraft,
  type PersonDetails,
} from "@/lib/events/answerDetails";
import { REQUIRED_LABEL, type EventQuestion } from "@/lib/events/questions";
import { cn } from "@/lib/utils";

/** The field an unanswered required question points focus at. */
export const questionFieldId = (questionId: string) => `answer-${questionId}`;
export const othersFieldId = (questionId: string) => `${questionFieldId(questionId)}-others`;

interface AnswerDetailsProps {
  asks: AnswerAsks;
  details: DetailsDraft;
  onChange: (details: DetailsDraft) => void;
  /** The people the answer names, the member first; `name` is "You" for them. */
  people: { id: string; name: string }[];
  viewerId: string;
  /** How many others come with it; null when this form doesn't ask. */
  othersComing: number | null;
  /** A required question holds up this answer, so it is marked. */
  going: boolean;
  /** The member's own food needs came from Supper club. */
  prefilled: boolean;
  /** Required questions left empty, once Save was pressed. */
  missing: readonly string[];
  othersErrors: Readonly<Record<string, string>>;
  disabled: boolean;
}

/** What an answer says to the hosts: food needs, the hosts' questions and a note. */
export function AnswerDetails({
  asks,
  details,
  onChange,
  people,
  viewerId,
  othersComing,
  going,
  prefilled,
  missing,
  othersErrors,
  disabled,
}: AnswerDetailsProps) {
  const id = useId();
  // One person answering for themselves needs no name on their fields.
  const named = people.length > 1 || people.some((p) => p.id !== viewerId);
  const setPerson = (personId: string, next: Partial<PersonDetails>) =>
    onChange({
      ...details,
      people: { ...details.people, [personId]: { ...(details.people[personId] ?? NO_PERSON_DETAILS), ...next } },
    });

  return (
    <div className="mt-4 divide-y divide-border rounded-xl bg-card px-4 text-foreground" data-testid="answer-details">
      {asks.foodNeeds && people.length > 0 && (
        <div className="space-y-4 py-4">
          {people.map((person) => {
            const fieldId = `${id}-food-${person.id}`;
            const help = person.id === viewerId ? (prefilled ? FOOD_PREFILLED : null) : KEEPS_SAVED;
            return (
              <div key={person.id} className="space-y-2">
                <Label htmlFor={fieldId} className="font-semibold leading-snug">
                  {named ? `${FOOD_LABEL}: ${person.name}` : FOOD_LABEL}
                </Label>
                <Textarea
                  id={fieldId}
                  rows={1}
                  className="min-h-12"
                  maxLength={FOOD_MAX}
                  value={details.people[person.id]?.foodNeeds ?? ""}
                  onChange={(e) => setPerson(person.id, { foodNeeds: e.target.value })}
                  disabled={disabled}
                  aria-describedby={help ? `${fieldId}-help` : undefined}
                />
                {help && (
                  <p id={`${fieldId}-help`} className="text-base text-muted-foreground">
                    {help}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
      {asks.questions.map((question) => {
        const fieldId = questionFieldId(question.id);
        const error = missing.includes(question.id) ? ANSWER_REQUIRED : undefined;
        const required = going && question.is_required;
        if (question.kind === "short_answer") {
          return (
            <div key={question.id} className="space-y-2 py-4">
              <Label htmlFor={fieldId} className="font-semibold leading-snug">
                <span className="min-w-0 break-words">
                  {question.prompt}
                  {required && <RequiredNote />}
                </span>
              </Label>
              <Input
                id={fieldId}
                maxLength={SHORT_ANSWER_MAX}
                value={details.shortAnswers[question.id] ?? ""}
                onChange={(e) =>
                  onChange({ ...details, shortAnswers: { ...details.shortAnswers, [question.id]: e.target.value } })
                }
                disabled={disabled}
                aria-required={required || undefined}
                {...invalidFieldProps(fieldId, error)}
              />
              <FieldError fieldId={fieldId} message={error} />
            </div>
          );
        }
        return (
          <div key={question.id} className="space-y-3 py-4">
            <p id={`${fieldId}-prompt`} className="break-words text-base font-semibold leading-snug">
              {question.prompt}
              {required && <RequiredNote />}
            </p>
            {people.map((person) => {
              const picked = details.people[person.id]?.choices[question.id];
              const own = person.id === viewerId;
              return (
                <div key={person.id} className="space-y-2">
                  {named && (
                    <p id={`${fieldId}-${person.id}`} className="text-base">
                      {person.name}
                    </p>
                  )}
                  <ChoiceButtons
                    question={question}
                    picked={picked}
                    fieldId={own ? fieldId : undefined}
                    labelledBy={named ? `${fieldId}-prompt ${fieldId}-${person.id}` : `${fieldId}-prompt`}
                    describedBy={own && error ? `${fieldId}-error` : own ? undefined : `${fieldId}-${person.id}-help`}
                    disabled={disabled}
                    onPick={(choiceId) => {
                      const choices = { ...(details.people[person.id]?.choices ?? {}) };
                      if (choiceId === picked) delete choices[question.id];
                      else choices[question.id] = choiceId;
                      setPerson(person.id, { choices });
                    }}
                  />
                  {own && <FieldError fieldId={fieldId} message={error} />}
                  {!own && (
                    <p id={`${fieldId}-${person.id}-help`} className="text-base text-muted-foreground">
                      {KEEPS_SAVED}
                    </p>
                  )}
                </div>
              );
            })}
            {!!othersComing && (
              <OthersChoices
                question={question}
                others={details.others}
                coming={othersComing}
                error={othersErrors[question.id]}
                disabled={disabled}
                onChange={(others) => onChange({ ...details, others })}
              />
            )}
          </div>
        );
      })}
      <div className="space-y-2 py-4">
        <Label htmlFor={`${id}-note`} className="font-semibold">
          {NOTE_LABEL}
        </Label>
        <Textarea
          id={`${id}-note`}
          maxLength={NOTE_MAX}
          value={details.note}
          onChange={(e) => onChange({ ...details, note: e.target.value })}
          disabled={disabled}
          aria-describedby={`${id}-note-help`}
        />
        <p id={`${id}-note-help`} className="text-base text-muted-foreground">
          {NOTE_HELP}
        </p>
      </div>
    </div>
  );
}

const RequiredNote = () => <span className="font-normal text-muted-foreground"> · {REQUIRED_LABEL}</span>;

interface ChoiceButtonsProps {
  question: EventQuestion;
  picked: string | undefined;
  /** Set on the first button, so an unanswered question can take focus. */
  fieldId: string | undefined;
  labelledBy: string;
  describedBy: string | undefined;
  disabled: boolean;
  onPick: (choiceId: string) => void;
}

/** One choice for one person. Tapping the picked one again clears it. */
function ChoiceButtons({ question, picked, fieldId, labelledBy, describedBy, disabled, onPick }: ChoiceButtonsProps) {
  return (
    <div role="group" aria-labelledby={labelledBy} aria-describedby={describedBy} className="flex flex-wrap gap-2">
      {question.choices.map((choice, i) => {
        const chosen = picked === choice.id;
        return (
          <button
            key={choice.id}
            id={i === 0 ? fieldId : undefined}
            type="button"
            aria-pressed={chosen}
            disabled={disabled}
            onClick={() => onPick(choice.id)}
            className={cn(
              "inline-flex min-h-12 min-w-24 max-w-full flex-auto items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-base font-semibold transition-colors disabled:opacity-60",
              chosen
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-foreground hover:bg-muted",
            )}
          >
            {chosen && <Check className="size-5 shrink-0" aria-hidden="true" />}
            <span className="min-w-0 break-words">{choice.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface OthersChoicesProps {
  question: EventQuestion;
  others: Readonly<Record<string, number>>;
  coming: number;
  error: string | undefined;
  disabled: boolean;
  onChange: (others: Record<string, number>) => void;
}

/** How many of the others coming have each choice. */
function OthersChoices({ question, others, coming, error, disabled, onChange }: OthersChoicesProps) {
  const id = useId();
  const [limitPressed, setLimitPressed] = useState(false);
  const left = coming - othersChosen(question, others);
  const shown = error ?? (limitPressed && left <= 0 ? OTHERS_TOO_MANY : undefined);
  const errorId = shown ? `${id}-error` : undefined;
  return (
    <div id={othersFieldId(question.id)} role="group" aria-labelledby={`${id}-title`} className="space-y-2">
      <p id={`${id}-title`} className="text-base">
        {OTHERS_COMING}
      </p>
      {question.choices.map((choice) => {
        const people = others[choice.id] ?? 0;
        return (
          <Stepper
            key={choice.id}
            label={choice.label}
            value={people}
            onChange={(next) => {
              setLimitPressed(false);
              onChange({ ...others, [choice.id]: next });
            }}
            max={Math.max(people + left, 0)}
            onLimit={() => setLimitPressed(true)}
            disabled={disabled}
            describedBy={errorId}
          />
        );
      })}
      {shown && (
        <p id={errorId} role="alert" className="text-base text-destructive">
          {shown}
        </p>
      )}
    </div>
  );
}
