"use client";

import { useState } from "react";
import { FamilyPersonPicker } from "@/components/family/FamilyPersonPicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { ADD_FAMILY, refusalMessage, type FamilyCandidate, type FamilySide } from "@/lib/family/links";
import type { FamilyRead } from "@/lib/family/reads";

interface AddFamilyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  relationships: readonly { value: FamilySide; label: string }[];
  search: (query: string) => Promise<FamilyRead<FamilyCandidate[]>>;
  suggest?: () => Promise<FamilyRead<FamilyCandidate[]>>;
  submitLabel: string;
  pendingLabel: string;
  /** Null once saved, or why it wasn't. */
  onSubmit: (person: FamilyCandidate, side: FamilySide) => Promise<string | null>;
}

/** Mounted only while open, so each opening starts empty and reads its own suggestions. */
function AddFamilyForm({
  onOpenChange,
  relationships,
  search,
  suggest,
  submitLabel,
  pendingLabel,
  onSubmit,
}: Omit<AddFamilyDialogProps, "open">) {
  const [person, setPerson] = useState<FamilyCandidate | null>(null);
  const [side, setSide] = useState<FamilySide | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const refusal = person && refusalMessage(person);

  async function submit() {
    if (!person || !side) return;
    setSaving(true);
    setFailure(null);
    const problem = await onSubmit(person, side);
    setSaving(false);
    if (problem) setFailure(problem);
    else onOpenChange(false);
  }

  return (
    <>
      <div className="space-y-6">
        <FamilyPersonPicker
          value={person}
          onChange={(next) => {
            setPerson(next);
            setFailure(null);
          }}
          search={search}
          suggest={suggest}
          error={refusal ?? failure}
        />
        <div className="space-y-2">
          <p aria-hidden="true" className="text-base font-medium">
            Relationship
          </p>
          <Segmented
            multiple
            label="Relationship"
            options={relationships}
            value={side ? [side] : []}
            // Choosing the other one changes it; choosing the same one keeps it.
            onChange={(next) => setSide(next.find((value) => value !== side) ?? side)}
          />
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={!person || !side || refusal !== null || saving}>
          {saving ? pendingLabel : submitLabel}
        </Button>
      </DialogFooter>
    </>
  );
}

export function AddFamilyDialog({ open, ...form }: AddFamilyDialogProps) {
  return (
    <Dialog open={open} onOpenChange={form.onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{ADD_FAMILY}</DialogTitle>
        </DialogHeader>
        {open && <AddFamilyForm {...form} />}
      </DialogContent>
    </Dialog>
  );
}
