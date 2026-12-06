"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  EMPTY_WITHOUT_ACCOUNT_DRAFT,
  MemberWithoutAccountFields,
  useFocusFirstInvalid,
  validateWithoutAccountDraft,
  withoutFieldError,
  type WithoutAccountDraft,
  type WithoutAccountErrors,
} from "@/components/directory/roster/MemberWithoutAccountFields";

interface AddMemberWithoutAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupName: string;
  /** Resolves to the messages to show beside the fields, or null once the member is added. */
  onAdd: (draft: WithoutAccountDraft) => Promise<WithoutAccountErrors | null>;
}

export function AddMemberWithoutAccountDialog({
  open,
  onOpenChange,
  groupName,
  onAdd,
}: AddMemberWithoutAccountDialogProps) {
  const [draft, setDraft] = useState<WithoutAccountDraft>(EMPTY_WITHOUT_ACCOUNT_DRAFT);
  const [errors, setErrors] = useState<WithoutAccountErrors>({});
  const [saving, setSaving] = useState(false);
  const focusFirstInvalid = useFocusFirstInvalid("add-without-account");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = validateWithoutAccountDraft(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstInvalid(found);
      return;
    }
    setSaving(true);
    let refused: WithoutAccountErrors | null;
    try {
      refused = await onAdd(draft);
    } finally {
      setSaving(false);
    }
    if (refused) {
      setErrors(refused);
      focusFirstInvalid(refused);
      return;
    }
    setDraft(EMPTY_WITHOUT_ACCOUNT_DRAFT);
  }

  return (
    // Closing mid-save would let this add's completion close a dialog opened after it.
    <Dialog open={open} onOpenChange={(next) => (next || !saving) && onOpenChange(next)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>Add member without an account</DialogTitle>
            <DialogDescription className="text-base">
              For someone in {groupName} who does not use two42. They cannot sign in. You can put them on
              teams and serving dates.
            </DialogDescription>
          </DialogHeader>

          <div className="py-4">
            <MemberWithoutAccountFields
              idPrefix="add-without-account"
              draft={draft}
              errors={errors}
              disabled={saving}
              onChange={(next, field) => {
                setDraft(next);
                setErrors((prev) => withoutFieldError(prev, field));
              }}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Adding…" : "Add member"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
