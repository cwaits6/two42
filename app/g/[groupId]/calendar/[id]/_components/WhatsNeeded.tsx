"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { removeSignUp, setMembersAddItems, type ItemResult } from "@/lib/events/itemActions";
import {
  asksWhichDates,
  canAddItem,
  emptyText,
  isFull,
  ITEMS_COPY,
  openLabel,
  showsList,
  signUpChoices,
  signUpLabel,
  signUpsOf,
  takenLabel,
  takeOffLabel,
  type EventItem,
  type EventItemList,
  type ItemSignUp,
} from "@/lib/events/items";
import { AssignDialog } from "./AssignDialog";
import { DeleteItemDialog, deleteOrAsk, ItemDialog, type DeleteQuestion } from "./ItemDialog";
import { SignUpDialog } from "./SignUpDialog";

interface WhatsNeededProps {
  /** The list of the date the page shows, or "failed" when it couldn't be read. */
  list: EventItemList | "failed";
  /** The date, keyed like an answer. */
  eventId: string;
  date: string;
  /** The date as the page names it. */
  dateLabel: string;
}

type Open =
  | { form: "item"; item: EventItem | null }
  | { form: "delete"; item: EventItem; start: DeleteQuestion }
  | { form: "signUp"; item: EventItem; signUp: ItemSignUp | null }
  | { form: "assign"; item: EventItem };

const CARD = "rounded-2xl border border-border bg-card p-6 font-sans text-base text-foreground";
const HEADING = "font-serif text-xl font-medium tracking-tight";

/** What to bring and which jobs to do on one date, and who has each. Nothing for a list with no items that the viewer can't add to. */
export function WhatsNeeded({ list, eventId, date, dateLabel }: WhatsNeededProps) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The switch as tapped, over the list it was tapped on, until the page is read again.
  const [tapped, setTapped] = useState<{ on: EventItemList | "failed"; to: boolean } | null>(null);
  const [savingSwitch, setSavingSwitch] = useState(false);

  // A list read since the tap holds the saved setting, whatever it is.
  if (tapped && !savingSwitch && tapped.on !== list) setTapped(null);

  if (list === "failed") {
    return (
      <section aria-labelledby={`${id}-title`} className={CARD}>
        <h2 id={`${id}-title`} className={HEADING}>
          {ITEMS_COPY.title}
        </h2>
        <p className="mt-2 text-muted-foreground">{ITEMS_COPY.loadFailed}</p>
      </section>
    );
  }
  if (!showsList(list)) return null;

  const subject = { eventId, date };
  const canChange = list.can_change;
  const membersAdd = tapped ? tapped.to : list.members_add_items;
  const openLine = openLabel(list.items);

  // Read again after a refusal too: it means the list here is out of date.
  const settled = (saved: boolean) => {
    if (saved) setOpen(null);
    router.refresh();
  };

  const run = async (action: () => Promise<ItemResult>) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const result = await action();
    setBusy(false);
    setFailure(result.failure);
    router.refresh();
  };

  const startDelete = async (item: EventItem) => {
    if (asksWhichDates(item, "delete")) {
      setFailure(null);
      setOpen({ form: "delete", item, start: { ask: "which" } });
      return;
    }
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const result = await deleteOrAsk(item, date, false);
    setBusy(false);
    if ("ask" in result) {
      setOpen({ form: "delete", item, start: result });
      return;
    }
    setFailure(result.failure);
    router.refresh();
  };

  const setSwitch = async (on: boolean) => {
    setTapped({ on: list, to: on });
    setSavingSwitch(true);
    setFailure(null);
    const result = await setMembersAddItems(eventId, on);
    setSavingSwitch(false);
    if (result.failure) {
      setTapped(null);
      setFailure(result.failure);
      return;
    }
    router.refresh();
  };

  const show = (next: Open) => {
    setFailure(null);
    setOpen(next);
  };

  return (
    <section aria-labelledby={`${id}-title`} className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className={HEADING}>
            {ITEMS_COPY.title}
          </h2>
          {openLine && <p className="mt-1 text-muted-foreground">{openLine}</p>}
        </div>
        {canAddItem(list) && (
          <Button variant="outline" className="w-full sm:w-auto" onClick={() => show({ form: "item", item: null })} disabled={busy}>
            <Plus aria-hidden="true" />
            {ITEMS_COPY.addItem}
          </Button>
        )}
      </div>

      <div role="alert">{failure && <p className="mt-3 font-semibold text-destructive">{failure}</p>}</div>

      {list.items.length === 0 ? (
        <p className="mt-4 text-muted-foreground">{emptyText(list)}</p>
      ) : (
        <ul className="mt-4 divide-y divide-border">
          {list.items.map((item) => {
            const signUps = signUpsOf(list, item.id);
            const full = isFull(item);
            const canSignUp = signUpChoices(list, item).canSignUp;
            const canAssign = list.is_host && canChange && !full;
            return (
              <li key={item.id} aria-labelledby={`${id}-${item.id}`} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h3 id={`${id}-${item.id}`} className="min-w-0 break-words text-lg font-semibold">
                    {item.name}
                  </h3>
                  <p className={full ? "font-semibold text-brand-primary-text" : "text-muted-foreground"}>{takenLabel(item)}</p>
                </div>

                {signUps.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {signUps.map((signUp) => {
                      const theirs = signUp.is_mine || signUp.is_ours;
                      return (
                        <li
                          key={signUp.id}
                          aria-labelledby={`${id}-${signUp.id}`}
                          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl bg-muted px-4 py-3"
                        >
                          <div className="min-w-0">
                            <p id={`${id}-${signUp.id}`} className="break-words font-medium">
                              {signUpLabel(signUp)}
                            </p>
                            {signUp.note && <p className="break-words text-muted-foreground">{signUp.note}</p>}
                          </div>
                          {canChange && (theirs || list.is_host) && (
                            <div className="flex flex-wrap gap-2">
                              {theirs && (
                                <Button variant="outline" onClick={() => show({ form: "signUp", item, signUp })} disabled={busy}>
                                  {ITEMS_COPY.editNote}
                                </Button>
                              )}
                              <Button variant="outline" onClick={() => run(() => removeSignUp(signUp.id))} disabled={busy}>
                                {theirs ? takeOffLabel(signUp) : ITEMS_COPY.remove}
                              </Button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {(canSignUp || canAssign || item.can_edit) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {canSignUp && (
                      <Button onClick={() => show({ form: "signUp", item, signUp: null })} disabled={busy}>
                        {ITEMS_COPY.signUp}
                      </Button>
                    )}
                    {canAssign && (
                      <Button variant="outline" onClick={() => show({ form: "assign", item })} disabled={busy}>
                        {ITEMS_COPY.assign}
                      </Button>
                    )}
                    {item.can_edit && (
                      <>
                        <Button variant="outline" onClick={() => show({ form: "item", item })} disabled={busy}>
                          {ITEMS_COPY.edit}
                        </Button>
                        <Button variant="outline" onClick={() => startDelete(item)} disabled={busy}>
                          {ITEMS_COPY.deleteItem}
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {list.is_host && canChange && (
        <div className="mt-5 flex items-start justify-between gap-4 border-t border-border pt-4">
          <div className="min-w-0">
            <p id={`${id}-members-add`} className="font-medium">
              {ITEMS_COPY.membersAdd}
            </p>
            <p id={`${id}-members-add-help`} className="mt-1 text-muted-foreground">
              {ITEMS_COPY.membersAddHelp}
            </p>
          </div>
          <Switch
            checked={membersAdd}
            onCheckedChange={setSwitch}
            disabled={savingSwitch}
            aria-labelledby={`${id}-members-add`}
            aria-describedby={`${id}-members-add-help`}
          />
        </div>
      )}

      {open?.form === "item" && (
        <ItemDialog
          key={open.item?.id ?? "new"}
          list={list}
          subject={subject}
          item={open.item}
          onClose={() => setOpen(null)}
          onSettled={settled}
        />
      )}
      {open?.form === "delete" && (
        <DeleteItemDialog
          key={open.item.id}
          item={open.item}
          date={date}
          dateLabel={dateLabel}
          start={open.start}
          onClose={() => setOpen(null)}
          onSettled={settled}
        />
      )}
      {open?.form === "signUp" && (
        <SignUpDialog
          key={open.signUp?.id ?? open.item.id}
          list={list}
          item={open.item}
          date={date}
          signUp={open.signUp}
          onClose={() => setOpen(null)}
          onSettled={settled}
        />
      )}
      {open?.form === "assign" && (
        <AssignDialog key={open.item.id} subject={subject} item={open.item} onClose={() => setOpen(null)} onSettled={settled} />
      )}
    </section>
  );
}
