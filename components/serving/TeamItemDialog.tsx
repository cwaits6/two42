"use client";

import { useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addTeamPdf, pdfProblem } from "@/components/serving/addTeamPdf";
import { TEAM_PAGE_COPY as COPY, linkAddress, linkFailure, linkProblem, titleProblem, type TeamPageItem } from "@/lib/serving/teamPage";
import { createClient } from "@/lib/supabase/client";

export type TeamItemForm = { kind: "link" } | { kind: "pdf" } | { kind: "title"; item: TeamPageItem };

const HEADINGS = { link: COPY.addLink, pdf: COPY.addPdf, title: COPY.editTitle } as const;

interface TeamItemDialogProps {
  teamId: string;
  form: TeamItemForm;
  onClose: () => void;
  onSaved: () => void;
  finalFocus?: RefObject<HTMLElement | null>;
}

/** Adds a link or a PDF, or changes an item's title. A failure keeps the form and what was entered. */
export function TeamItemDialog({ teamId, form, onClose, onSaved, finalFocus }: TeamItemDialogProps) {
  const [title, setTitle] = useState(form.kind === "title" ? form.item.title : "");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [problems, setProblems] = useState<{ title?: string; target?: string }>({});
  const [saving, setSaving] = useState(false);
  // The id the chosen file was last sent under, so trying again never lists it twice.
  const sent = useRef<{ file: File; id: string } | null>(null);

  async function send(): Promise<string | null> {
    if (form.kind === "pdf") {
      if (!file) return COPY.notPdf;
      if (sent.current?.file !== file) sent.current = { file, id: crypto.randomUUID() };
      return addTeamPdf(teamId, { id: sent.current.id, title: title.trim(), file });
    }
    const supabase = createClient();
    if (form.kind === "title") {
      const { error } = await supabase.rpc("team_item_rename", { _item_id: form.item.id, _title: title.trim() });
      return error ? COPY.titleNotSaved : null;
    }
    const { error } = await supabase.rpc("team_link_add", { _team_id: teamId, _title: title.trim(), _url: linkAddress(url) });
    return error ? linkFailure(error) : null;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const found = {
        title: titleProblem(title) ?? undefined,
        target:
          (form.kind === "link"
            ? linkProblem(url)
            : form.kind === "pdf"
              ? file
                ? await pdfProblem(file)
                : COPY.notPdf
              : null) ?? undefined,
      };
      setProblems(found);
      if (found.title || found.target) return;
      const failure = await send();
      if (failure) toast.error(failure);
      else onSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>{HEADINGS[form.kind]}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="team-item-title">{COPY.title}</Label>
            <Input
              id="team-item-title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setProblems((p) => ({ ...p, title: undefined }));
              }}
              autoComplete="off"
              {...invalidFieldProps("team-item-title", problems.title)}
            />
            <FieldError fieldId="team-item-title" message={problems.title} />
          </div>
          {form.kind === "link" && (
            <div className="space-y-2">
              <Label htmlFor="team-item-link">{COPY.link}</Label>
              <Input
                id="team-item-link"
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoComplete="off"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setProblems((p) => ({ ...p, target: undefined }));
                }}
                {...invalidFieldProps("team-item-link", problems.target)}
              />
              <FieldError fieldId="team-item-link" message={problems.target} />
            </div>
          )}
          {form.kind === "pdf" && (
            <div className="space-y-2">
              <Label htmlFor="team-item-pdf">{COPY.pdf}</Label>
              <Input
                id="team-item-pdf"
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setProblems((p) => ({ ...p, target: undefined }));
                }}
                {...invalidFieldProps("team-item-pdf", problems.target)}
              />
              <FieldError fieldId="team-item-pdf" message={problems.target} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              {COPY.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {form.kind === "title" ? COPY.save : HEADINGS[form.kind]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
