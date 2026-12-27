"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TeamChatHelp } from "@/components/messages/TeamChatHelp";
import { Settings } from "lucide-react";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";
import {
  DEFAULT_TEAM_DATES,
  MAX_EXTRA_WEEKS,
  MAX_WINDOW_WEEKS,
  blockError,
  sundaysLabel,
  windowWeeksError,
} from "@/lib/serving/dates";
import { DEFAULT_SEND_HOUR, SEND_HOUR_OPTIONS } from "@/lib/serving/reminders";
import { TEAM_REQUEST_COPY } from "@/lib/serving/teamRequests";

const DAY_OPTIONS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, dow) => ({
  value: dow,
  label,
}));

const SCHEDULE_OPTIONS = [
  { value: "rolling", label: "Rolling" },
  { value: "set", label: "Set dates" },
] as const;

const EXTRA_WEEKS_OPTIONS = Array.from({ length: MAX_EXTRA_WEEKS + 1 }, (_, n) => ({
  value: n,
  label: n === 0 ? "No" : `${n} more`,
}));

interface ServingSettingsDialogProps {
  teamId: string;
  settings: {
    enabled: boolean;
    reminder_days: number[];
    schedule: "rolling" | "set";
    window_weeks: number;
    date_from: string | null;
    date_to: string | null;
    extra_weeks: number;
    send_hour: number | null;
  } | null;
  /** The team's chat switch as saved; null when the church has Messages off, and no switch is shown. */
  chatEnabled: boolean | null;
  /** Whether people can ask to join, as saved, and the help for this team's approvers; null where the switch is shown elsewhere. */
  requests: { open: boolean; help: string } | null;
}

export function ServingSettingsDialog({ teamId, settings, chatEnabled, requests }: ServingSettingsDialogProps) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(settings?.enabled ?? false);
  const [reminderDays, setReminderDays] = useState<number[]>(settings?.reminder_days ?? [4, 5]);
  const [schedule, setSchedule] = useState<"rolling" | "set">(settings?.schedule ?? "rolling");
  const [windowWeeks, setWindowWeeks] = useState(String(settings?.window_weeks ?? DEFAULT_TEAM_DATES.window_weeks));
  const [dateFrom, setDateFrom] = useState(settings?.date_from ?? "");
  const [dateTo, setDateTo] = useState(settings?.date_to ?? "");
  const [extraWeeks, setExtraWeeks] = useState(settings?.extra_weeks ?? 0);
  // The hour applies either way; it is stored only once someone picks one,
  // so an untouched team stays "not chosen".
  const [sendHour, setSendHour] = useState(String(settings?.send_hour ?? DEFAULT_SEND_HOUR));
  const [sendHourChosen, setSendHourChosen] = useState(false);
  // The page that passes chatEnabled may not re-read it after a save, so the saved value is kept here.
  const [savedChat, setSavedChat] = useState(chatEnabled ?? true);
  const [chat, setChat] = useState(savedChat);
  // A refresh can bring a value changed elsewhere; take it unless the switch has an unsaved edit.
  const [chatProp, setChatProp] = useState(chatEnabled);
  if (chatEnabled !== chatProp) {
    setChatProp(chatEnabled);
    if (chatEnabled !== null && chatEnabled !== undefined) {
      if (chat === savedChat) setChat(chatEnabled);
      setSavedChat(chatEnabled);
    }
  }
  // Kept the same way as the chat switch: the saved value, then any edit on top of it.
  const requestsSaved = requests?.open ?? false;
  const [savedRequests, setSavedRequests] = useState(requestsSaved);
  const [requestsOpen, setRequestsOpen] = useState(savedRequests);
  const [requestsProp, setRequestsProp] = useState(requestsSaved);
  if (requestsSaved !== requestsProp) {
    setRequestsProp(requestsSaved);
    if (requestsOpen === savedRequests) setRequestsOpen(requestsSaved);
    setSavedRequests(requestsSaved);
  }
  const [weeksError, setWeeksError] = useState<string | undefined>();
  const [datesError, setDatesError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const weeksRef = useRef<HTMLInputElement>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const supabase = createClient();
  const id = useId();
  const enabledId = `${id}-enabled`;
  const weeksId = `${id}-weeks`;
  const fromId = `${id}-from`;
  const toId = `${id}-to`;
  const hourId = `${id}-hour`;
  const chatId = `${id}-chat`;
  const requestsId = `${id}-requests`;

  const blockCount = schedule === "set" && !blockError(dateFrom, dateTo) ? sundaysLabel(dateFrom, dateTo) : null;

  async function save() {
    const weeksProblem = schedule === "rolling" ? windowWeeksError(windowWeeks) : undefined;
    const datesProblem = schedule === "set" ? blockError(dateFrom, dateTo) : undefined;
    setWeeksError(weeksProblem);
    setDatesError(datesProblem);
    if (weeksProblem) {
      weeksRef.current?.focus();
      return;
    }
    if (datesProblem) {
      fromRef.current?.focus();
      return;
    }

    setSaving(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    // A write the RLS policy rejects matches zero rows without an error.
    const { data, error: saveError } = await supabase
      .from("serving_team_settings")
      .upsert({
        team_id: teamId,
        enabled,
        reminder_days: reminderDays,
        schedule,
        window_weeks: schedule === "rolling" ? Number(windowWeeks) : (settings?.window_weeks ?? DEFAULT_TEAM_DATES.window_weeks),
        date_from: schedule === "set" ? dateFrom : null,
        date_to: schedule === "set" ? dateTo : null,
        extra_weeks: extraWeeks,
        send_hour: sendHourChosen ? Number(sendHour) : (settings?.send_hour ?? null),
        updated_by: user?.id,
      })
      .select("team_id");

    if (saveError || !data?.length) {
      setSaving(false);
      toast.error(failureMessage("save the team settings"));
      return;
    }

    // After the settings, so a failure here leaves only the chat switch unsaved
    // and a retry repeats nothing that took. team_chat_set() decides who may
    // set it: the team's lead, someone who manages teams or a church admin.
    if (chatEnabled !== null && chat !== savedChat) {
      const { error: chatError } = await supabase.rpc("team_chat_set", { _team_id: teamId, _on: chat });
      if (chatError) {
        setSaving(false);
        setChat(savedChat);
        toast.error(`The other settings were saved. ${failureMessage("change Team chat")}`);
        router.refresh();
        return;
      }
      setSavedChat(chat);
    }
    // team_requests_set() decides who may set it: the team's lead or someone who manages teams.
    if (requests !== null && requestsOpen !== savedRequests) {
      const { error: requestsError } = await supabase.rpc("team_requests_set", { _team_id: teamId, _on: requestsOpen });
      if (requestsError) {
        setSaving(false);
        setRequestsOpen(savedRequests);
        toast.error(`The other settings were saved. ${failureMessage(`change ${TEAM_REQUEST_COPY.setting}`)}`);
        router.refresh();
        return;
      }
      setSavedRequests(requestsOpen);
    }
    setSaving(false);
    toast.success("Team settings saved.");
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Settings aria-hidden="true" />
        Team settings
      </Button>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-sm overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Team settings</DialogTitle>
        </DialogHeader>

        <div className="space-y-6 py-2">
          <RequiredLegend />
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={enabledId} className="text-base">
              People can sign up
            </Label>
            <Switch id={enabledId} checked={enabled} onCheckedChange={setEnabled} />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <Label className="text-base">Serving dates</Label>
              {blockCount && <span className="text-base text-muted-foreground">{blockCount}</span>}
            </div>
            <Segmented
              label="Serving dates"
              options={SCHEDULE_OPTIONS}
              value={schedule}
              onChange={setSchedule}
              className="w-full *:flex-1"
            />
            {schedule === "rolling" ? (
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <Label htmlFor={weeksId} className="text-base" required>
                    Next
                  </Label>
                  <Input
                    ref={weeksRef}
                    id={weeksId}
                    aria-required="true"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_WINDOW_WEEKS}
                    value={windowWeeks}
                    onChange={(e) => setWindowWeeks(e.target.value)}
                    className="w-20"
                    {...invalidFieldProps(weeksId, weeksError)}
                  />
                  <span className="text-base">weeks</span>
                </div>
                <FieldError fieldId={weeksId} message={weeksError} />
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={fromId} className="text-base" required>
                      From
                    </Label>
                    <Input
                      ref={fromRef}
                      id={fromId}
                      aria-required="true"
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      {...invalidFieldProps(fromId, datesError)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={toId} className="text-base" required>
                      To
                    </Label>
                    <Input
                      id={toId}
                      aria-required="true"
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      {...invalidFieldProps(toId, datesError)}
                    />
                  </div>
                </div>
                <FieldError fieldId={fromId} message={datesError} />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label className="text-base">Ask for more weeks?</Label>
            <Segmented
              label="Ask for more weeks?"
              options={EXTRA_WEEKS_OPTIONS}
              value={extraWeeks}
              onChange={setExtraWeeks}
              className="w-full *:flex-1"
            />
          </div>

          <div className="space-y-2">
            <Label className="text-base">Reminder days</Label>
            <Segmented
              label="Reminder days"
              multiple
              options={DAY_OPTIONS}
              value={reminderDays}
              onChange={(days) => setReminderDays(days.sort((a, b) => a - b))}
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={hourId} className="text-base">
              Reminder time
            </Label>
            <Select
              items={SEND_HOUR_OPTIONS}
              value={sendHour}
              onValueChange={(value) => {
                if (value === null) return;
                setSendHour(value);
                setSendHourChosen(true);
              }}
            >
              <SelectTrigger id={hourId} className="h-12 text-base" aria-label="Reminder time">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SEND_HOUR_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {chatEnabled !== null && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor={chatId} className="text-base">
                  Team chat
                </Label>
                <Switch
                  id={chatId}
                  checked={chat}
                  disabled={saving}
                  aria-describedby={`${chatId}-help`}
                  onCheckedChange={setChat}
                />
              </div>
              <TeamChatHelp id={`${chatId}-help`} />
            </div>
          )}

          {requests !== null && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={requestsId} className="text-base">
                {TEAM_REQUEST_COPY.setting}
              </Label>
              <Switch
                id={requestsId}
                checked={requestsOpen}
                disabled={saving}
                aria-describedby={`${requestsId}-help`}
                onCheckedChange={setRequestsOpen}
              />
            </div>
            <p id={`${requestsId}-help`} className="text-base text-muted-foreground">
              {requests.help}
            </p>
          </div>
          )}

          <Button onClick={save} disabled={saving} className="w-full">
            {saving ? "Saving…" : "Save settings"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
