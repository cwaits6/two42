"use client";

import { useRef, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import {
  ADD_CHOICE,
  ADD_QUESTION,
  ANSWERED_HELP,
  ASK_FOOD_NEEDS_LABEL,
  CHOICE_LIMIT,
  CHOICE_MAX,
  choiceLabel,
  DELETE_ANSWERED_TITLE,
  DELETE_QUESTION,
  deleteChoiceLabel,
  KIND_LABELS,
  newQuestion,
  PROMPT_MAX,
  QUESTION_LABEL,
  QUESTION_LIMIT,
  QUESTIONS_HELP,
  QUESTIONS_TITLE,
  REQUIRED_LABEL,
  withKind,
  type EventQuestion,
  type QuestionKind,
} from "@/lib/events/questions";

const KINDS = (Object.keys(KIND_LABELS) as QuestionKind[]).map((value) => ({ value, label: KIND_LABELS[value] }));

interface QuestionsSectionProps {
  questions: readonly EventQuestion[];
  onChange: (questions: EventQuestion[]) => void;
  foodNeeds: boolean;
  onFoodNeedsChange: (on: boolean) => void;
  /** By the id of the question or choice each belongs to, which is also its input's id. */
  errors: Readonly<Record<string, string>>;
  /** The questions as last read; none for an event being added. */
  stored?: readonly EventQuestion[];
  /** The stored questions someone has answered. */
  answeredIds?: readonly string[];
  /** Deletes an answered question and its answers at once; true once it is gone. */
  onDeleteAnswered?: (id: string) => Promise<boolean>;
}

/** What hosts ask with an answer. Shown while Ask for RSVPs is on, for every date of an event. */
export function QuestionsSection({
  questions,
  onChange,
  foodNeeds,
  onFoodNeedsChange,
  errors,
  stored = [],
  answeredIds = [],
  onDeleteAnswered,
}: QuestionsSectionProps) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const section = useRef<HTMLHeadingElement>(null);

  const replace = (next: EventQuestion) => onChange(questions.map((q) => (q.id === next.id ? next : q)));
  // The control that was tapped leaves the page, so focus goes to the section.
  const drop = (id: string) => {
    onChange(questions.filter((q) => q.id !== id));
    section.current?.focus({ preventScroll: true });
  };

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-background p-4">
      <div>
        <h2 ref={section} tabIndex={-1} className="font-sans text-lg font-semibold text-foreground outline-none">
          {QUESTIONS_TITLE}
        </h2>
        <p className="text-base text-muted-foreground">{QUESTIONS_HELP}</p>
      </div>

      {questions.map((question, index) => {
        const saved = stored.find((q) => q.id === question.id);
        const answered = !!saved && answeredIds.includes(question.id);
        return (
          <div
            key={question.id}
            role="group"
            aria-label={`${QUESTION_LABEL} ${index + 1}`}
            className="space-y-4 rounded-2xl border border-border bg-card p-4"
          >
            {answered && <p className="text-base text-muted-foreground">{ANSWERED_HELP}</p>}
            <div className="space-y-2">
              <Label htmlFor={question.id} className="text-lg" required>
                {QUESTION_LABEL}
              </Label>
              <Input
                id={question.id}
                aria-required="true"
                maxLength={PROMPT_MAX}
                className="h-12 text-lg"
                value={question.prompt}
                onChange={(e) => replace({ ...question, prompt: e.target.value })}
                {...invalidFieldProps(question.id, errors[question.id])}
              />
              <FieldError fieldId={question.id} message={errors[question.id]} />
            </div>

            {answered ? (
              <p className="text-base font-semibold text-foreground">{KIND_LABELS[question.kind]}</p>
            ) : (
              <Segmented
                label={`${QUESTION_LABEL} ${index + 1}`}
                options={KINDS}
                value={question.kind}
                onChange={(kind) => replace(withKind(question, kind, () => crypto.randomUUID()))}
              />
            )}

            {question.kind === "choice" && (
              <div className="space-y-3">
                {question.choices.map((choice, i) => {
                  const canDelete =
                    question.choices.length > 1 && !(answered && saved.choices.some((c) => c.id === choice.id));
                  return (
                    <div key={choice.id} className="space-y-2">
                      <Label htmlFor={choice.id} required>
                        {choiceLabel(i)}
                      </Label>
                      <div className="flex items-center gap-2">
                        <Input
                          id={choice.id}
                          aria-required="true"
                          maxLength={CHOICE_MAX}
                          className="h-12 text-lg"
                          value={choice.label}
                          onChange={(e) =>
                            replace({
                              ...question,
                              choices: question.choices.map((c) => (c.id === choice.id ? { ...c, label: e.target.value } : c)),
                            })
                          }
                          {...invalidFieldProps(choice.id, errors[choice.id])}
                        />
                        {canDelete && (
                          <Button
                            type="button"
                            variant="ghost"
                            className="size-12 shrink-0"
                            aria-label={deleteChoiceLabel(i)}
                            onClick={() =>
                              replace({ ...question, choices: question.choices.filter((c) => c.id !== choice.id) })
                            }
                          >
                            <X aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                      <FieldError fieldId={choice.id} message={errors[choice.id]} />
                    </div>
                  );
                })}
                {question.choices.length < CHOICE_LIMIT && (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-12"
                    onClick={() =>
                      replace({ ...question, choices: [...question.choices, { id: crypto.randomUUID(), label: "" }] })
                    }
                  >
                    <Plus aria-hidden="true" />
                    {ADD_CHOICE}
                  </Button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-h-12 items-center gap-3">
                <Checkbox
                  id={`${question.id}-required`}
                  checked={question.is_required}
                  disabled={answered && !saved.is_required}
                  onCheckedChange={(is_required) => replace({ ...question, is_required })}
                />
                <Label htmlFor={`${question.id}-required`} className="min-h-12 text-lg">
                  {REQUIRED_LABEL}
                </Label>
              </div>
              <Button
                type="button"
                variant="outline"
                className="min-h-12"
                onClick={() => (answered ? setConfirming(question.id) : drop(question.id))}
              >
                <Trash2 aria-hidden="true" />
                {DELETE_QUESTION}
              </Button>
            </div>
          </div>
        );
      })}

      {questions.length < QUESTION_LIMIT && (
        <Button
          type="button"
          variant="outline"
          className="min-h-12"
          onClick={() => onChange([...questions, newQuestion(crypto.randomUUID())])}
        >
          <Plus aria-hidden="true" />
          {ADD_QUESTION}
        </Button>
      )}

      <div className="flex min-h-12 items-center gap-3 border-t border-border pt-4">
        <Switch id="ask_food_needs" checked={foodNeeds} onCheckedChange={onFoodNeedsChange} />
        <Label htmlFor="ask_food_needs" className="text-lg">
          {ASK_FOOD_NEEDS_LABEL}
        </Label>
      </div>

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={DELETE_ANSWERED_TITLE}
        confirmLabel={DELETE_QUESTION}
        finalFocus={section}
        onConfirm={async () => {
          if (!confirming || !(await onDeleteAnswered?.(confirming))) return;
          onChange(questions.filter((q) => q.id !== confirming));
          setConfirming(null);
        }}
      />
    </div>
  );
}
