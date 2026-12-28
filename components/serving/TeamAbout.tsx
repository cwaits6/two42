"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LinkedText } from "@/components/serving/LinkedText";
import { Button } from "@/components/ui/button";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Textarea } from "@/components/ui/textarea";
import { useLeaveGuard } from "@/components/useLeaveGuard";
import { TEAM_PAGE_COPY as COPY, aboutProblem } from "@/lib/serving/teamPage";
import { createClient } from "@/lib/supabase/client";

/** What the server read. An object, so each server render is told apart even when it holds the same text. */
export interface AboutRead {
  text: string | null;
  failed: boolean;
}

interface TeamAboutProps {
  teamId: string;
  read: AboutRead;
  canEdit: boolean;
}

/** The team's longer write-up. Someone who can change the page edits it in place. */
export function TeamAbout({ teamId, read, canEdit }: TeamAboutProps) {
  const router = useRouter();
  const headingId = useId();
  const fieldId = useId();
  const [text, setText] = useState(read.text);
  const [seen, setSeen] = useState(read);
  // Null while nobody is editing.
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  // Closing the editor removes the focused button, so focus goes back to the one that opened it.
  useEffect(() => {
    if (draft === null && wasEditing.current) editButton.current?.focus();
    wasEditing.current = draft !== null;
  }, [draft]);
  if (read !== seen) {
    setSeen(read);
    setText(read.text);
  }
  const dirty = draft !== null && draft.trim() !== (text ?? "").trim();
  const leaveGuard = useLeaveGuard(dirty);

  function close() {
    setDraft(null);
    setProblem(null);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (draft === null || saving) return;
    const found = aboutProblem(draft);
    setProblem(found);
    if (found) return;
    setSaving(true);
    try {
      const { error } = await createClient().rpc("team_about_save", { _team_id: teamId, _about: draft });
      if (error) throw error;
    } catch {
      toast.error(COPY.aboutNotSaved);
      return;
    } finally {
      setSaving(false);
    }
    setText(draft.trim() || null);
    close();
    router.refresh();
  }

  return (
    <section aria-labelledby={headingId}>
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={headingId} className="text-2xl font-bold text-brand-primary-text">
          {COPY.about}
        </h2>
        {canEdit && draft === null && (
          <Button ref={editButton} variant="outline" disabled={read.failed} onClick={() => setDraft(text ?? "")}>
            {COPY.editAbout}
          </Button>
        )}
      </div>

      {draft !== null ? (
        <form onSubmit={save} className="mt-3 space-y-3">
          <Textarea
            id={fieldId}
            aria-labelledby={headingId}
            autoFocus
            rows={8}
            className="min-h-48"
            value={draft}
            readOnly={saving}
            onChange={(e) => setDraft(e.target.value)}
            {...invalidFieldProps(fieldId, problem ?? undefined)}
          />
          <FieldError fieldId={fieldId} message={problem ?? undefined} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving}>
              {COPY.save}
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={close}>
              {COPY.cancel}
            </Button>
          </div>
        </form>
      ) : read.failed ? (
        <p role="status" className="mt-3 rounded-2xl border border-border bg-muted px-5 py-4 text-base text-foreground">
          {COPY.aboutNotLoaded}
        </p>
      ) : (
        text && (
          <LinkedText
            text={text}
            className="mt-3 rounded-2xl border border-border bg-card p-5 text-base whitespace-pre-line text-foreground [overflow-wrap:anywhere]"
          />
        )
      )}

      <ConfirmDialog
        open={leaveGuard.asking}
        onOpenChange={(open) => !open && leaveGuard.stay()}
        title="Leave without saving?"
        description="Your changes to this page will be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onConfirm={async () => leaveGuard.leave()}
      />
    </section>
  );
}
