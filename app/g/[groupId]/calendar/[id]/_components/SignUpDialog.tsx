"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setSignUpNote, signUpForItem } from "@/lib/events/itemActions";
import {
  ITEM_NOTE_MAX,
  itemNote,
  ITEMS_COPY,
  signUpChoices,
  type EventItem,
  type EventItemList,
  type ItemSignUp,
} from "@/lib/events/items";
import { ItemChoice } from "./ItemChoice";

type Who = "household" | "me";

interface SignUpDialogProps {
  list: EventItemList;
  item: EventItem;
  date: string;
  /** The sign-up whose note is changed, or null to sign up. */
  signUp: ItemSignUp | null;
  onClose: () => void;
  /** After each try; `saved` closes the form. */
  onSettled: (saved: boolean) => void;
}

/** Signs someone up on an item, for their household when it can be offered, or changes a sign-up's note. */
export function SignUpDialog({ list, item, date, signUp, onClose, onSettled }: SignUpDialogProps) {
  const id = useId();
  const choices = signUpChoices(list, item);
  const householdOption = signUp ? null : choices.household;
  const [who, setWho] = useState<Who>(householdOption ? choices.startsOn : "me");
  const [note, setNote] = useState(signUp?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const cleanNote = itemNote(note);
  const canSave = !saving && cleanNote !== null;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || cleanNote === null) return;
    setSaving(true);
    setFailure(null);
    const result = signUp
      ? await setSignUpNote(signUp.id, cleanNote)
      : await signUpForItem(item.id, date, !!householdOption && who === "household", cleanNote);
    setSaving(false);
    setFailure(result.failure);
    onSettled(result.failure === null);
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <form onSubmit={save} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{signUp ? ITEMS_COPY.editNote : ITEMS_COPY.signUp}</DialogTitle>
            <DialogDescription className="break-words">{item.name}</DialogDescription>
          </DialogHeader>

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

          <div role="alert">{failure && <p className="font-semibold text-destructive">{failure}</p>}</div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {ITEMS_COPY.cancel}
            </Button>
            <Button type="submit" disabled={!canSave}>
              {signUp ? ITEMS_COPY.save : ITEMS_COPY.signUp}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
