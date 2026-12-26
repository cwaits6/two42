"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addItem, changeItem, countItemSignUps, deleteItem, type ItemDate, type ItemResult } from "@/lib/events/itemActions";
import {
  addChoiceHousehold,
  asksWhichDates,
  deleteConfirmText,
  deleteWhichText,
  ITEM_NAME_MAX,
  ITEM_NEEDED_MAX,
  ITEM_NEEDED_MIN,
  ITEM_NOTE_MAX,
  itemName,
  itemNeeded,
  itemNote,
  ITEMS_COPY,
  type EventItem,
  type EventItemList,
} from "@/lib/events/items";
import { ItemChoice } from "./ItemChoice";

type Dates = "this" | "every";
type Who = "household" | "me";

const DATE_OPTIONS = [
  { value: "this", label: ITEMS_COPY.thisDate },
  { value: "every", label: ITEMS_COPY.everyDate },
] as const;

interface ItemDialogProps {
  list: EventItemList;
  subject: ItemDate;
  /** The item to change, or null to add one. */
  item: EventItem | null;
  onClose: () => void;
  /** After each try; `saved` closes the form. */
  onSettled: (saved: boolean) => void;
}

/**
 * The form an item is added or changed with. A host sets the number needed
 * and, on a repeating event, which dates; a member who adds their own item is
 * signed up on it, so they say who for and can leave a note.
 */
export function ItemDialog({ list, subject, item, onClose, onSettled }: ItemDialogProps) {
  const id = useId();
  const isHost = list.is_host;
  const householdOption = item || isHost ? null : addChoiceHousehold(list);
  const asksDates = isHost && (item ? asksWhichDates(item, "change") : list.repeats);
  const [name, setName] = useState(item?.name ?? "");
  const [needed, setNeeded] = useState(String(item?.needed ?? ITEM_NEEDED_MIN));
  const [dates, setDates] = useState<Dates>("this");
  const [who, setWho] = useState<Who>(householdOption ? "household" : "me");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const cleanName = itemName(name);
  const cleanNeeded = isHost ? itemNeeded(needed) : (item?.needed ?? ITEM_NEEDED_MIN);
  const cleanNote = itemNote(note);
  const canSave = !saving && cleanName !== null && cleanNeeded !== null && cleanNote !== null;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || cleanName === null || cleanNeeded === null || cleanNote === null) return;
    setSaving(true);
    setFailure(null);
    const everyDate = asksDates && dates === "every";
    let result: ItemResult;
    if (item) {
      result = await changeItem(item.id, subject.date, { name: cleanName, needed: cleanNeeded, everyDate });
    } else if (isHost) {
      result = await addItem(subject, { name: cleanName, needed: cleanNeeded, everyDate });
    } else {
      result = await addItem(subject, {
        name: cleanName,
        needed: cleanNeeded,
        everyDate: false,
        forHousehold: householdOption !== null && who === "household",
        note: cleanNote,
      });
    }
    setSaving(false);
    setFailure(result.failure);
    onSettled(result.failure === null);
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <form onSubmit={save} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{item ? ITEMS_COPY.edit : ITEMS_COPY.addItem}</DialogTitle>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor={`${id}-name`}>{ITEMS_COPY.name}</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={ITEM_NAME_MAX}
              autoComplete="off"
              disabled={saving}
            />
          </div>

          {isHost && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-needed`}>{ITEMS_COPY.needed}</Label>
              <Input
                id={`${id}-needed`}
                type="number"
                inputMode="numeric"
                min={ITEM_NEEDED_MIN}
                max={ITEM_NEEDED_MAX}
                step={1}
                value={needed}
                onChange={(e) => setNeeded(e.target.value)}
                disabled={saving}
                className="w-28"
              />
            </div>
          )}

          {asksDates && (
            <ItemChoice
              label={item ? ITEMS_COPY.changeWhich : ITEMS_COPY.addTo}
              options={DATE_OPTIONS}
              value={dates}
              onChange={setDates}
              disabled={saving}
            />
          )}

          {householdOption && (
            <ItemChoice<Who>
              label={ITEMS_COPY.who}
              options={[
                { value: "household", label: householdOption },
                { value: "me", label: ITEMS_COPY.justMe },
              ]}
              value={who}
              onChange={setWho}
              disabled={saving}
            />
          )}

          {!item && !isHost && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-note`}>{ITEMS_COPY.note}</Label>
              <Input
                id={`${id}-note`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={ITEM_NOTE_MAX}
                autoComplete="off"
                disabled={saving}
                aria-describedby={`${id}-note-help`}
              />
              <p id={`${id}-note-help`} className="text-muted-foreground">
                {ITEMS_COPY.noteHelp}
              </p>
            </div>
          )}

          <div role="alert">{failure && <p className="font-semibold text-destructive">{failure}</p>}</div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {ITEMS_COPY.cancel}
            </Button>
            <Button type="submit" disabled={!canSave}>
              {ITEMS_COPY.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What a delete still has to ask: which dates, or whether to take the sign-ups with it. */
export type DeleteQuestion = { ask: "which" } | { ask: "confirm"; count: number; everyDate: boolean };

/** Deletes an item unless it has more sign-ups than the `seen` already confirmed; then hands back the question to ask. */
export async function deleteOrAsk(
  item: EventItem,
  date: string,
  everyDate: boolean,
  seen = 0,
): Promise<ItemResult | Extract<DeleteQuestion, { ask: "confirm" }>> {
  const count = await countItemSignUps(item.id, date, everyDate);
  if (count === null) return { failure: ITEMS_COPY.saveFailed };
  if (count > seen) return { ask: "confirm", count, everyDate };
  return deleteItem(item.id, date, everyDate, seen);
}

interface DeleteItemDialogProps {
  item: EventItem;
  date: string;
  /** The date the page shows, as the question names it. */
  dateLabel: string;
  start: DeleteQuestion;
  onClose: () => void;
  onSettled: (saved: boolean) => void;
}

/** The questions before an item is deleted: from which dates, then with its sign-ups. */
export function DeleteItemDialog({ item, date, dateLabel, start, onClose, onSettled }: DeleteItemDialogProps) {
  const [question, setQuestion] = useState(start);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const run = async (action: () => Promise<ItemResult | Extract<DeleteQuestion, { ask: "confirm" }>>) => {
    setPending(true);
    setFailure(null);
    const result = await action();
    setPending(false);
    if ("ask" in result) {
      setQuestion(result);
      return;
    }
    setFailure(result.failure);
    onSettled(result.failure === null);
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{question.ask === "which" ? ITEMS_COPY.deleteWhichTitle : ITEMS_COPY.deleteTitle}</DialogTitle>
          <DialogDescription>
            {question.ask === "which" ? deleteWhichText(dateLabel) : deleteConfirmText(question.count, question.everyDate)}
          </DialogDescription>
        </DialogHeader>
        <div role="alert">{failure && <p className="font-semibold text-destructive">{failure}</p>}</div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {ITEMS_COPY.cancel}
          </Button>
          {question.ask === "which" ? (
            <>
              <Button variant="destructive" onClick={() => run(() => deleteOrAsk(item, date, true))} disabled={pending}>
                {ITEMS_COPY.allDates}
              </Button>
              <Button variant="destructive" onClick={() => run(() => deleteOrAsk(item, date, false))} disabled={pending}>
                {ITEMS_COPY.thisDate}
              </Button>
            </>
          ) : (
            <Button
              variant="destructive"
              onClick={() => run(() => deleteOrAsk(item, date, question.everyDate, question.count))}
              disabled={pending}
            >
              {ITEMS_COPY.deleteItem}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
