"use client";

import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  REPLY_BY_HELP,
  REPLY_BY_LABEL,
  SPOT_LIMIT_HELP,
  SPOT_LIMIT_LABEL,
  type SpotDraft,
} from "@/lib/events/spots";

interface SpotFieldsProps {
  value: SpotDraft;
  onChange: (value: SpotDraft) => void;
  /** A repeating event takes no reply-by date. */
  repeats: boolean;
  errors: { spot_limit?: string; reply_by?: string };
}

/** The most attendees a date takes, and until when it takes replies. Shown while Ask for RSVPs is on. */
export function SpotFields({ value, onChange, repeats, errors }: SpotFieldsProps) {
  const describe = (id: "spot_limit" | "reply_by") => {
    const invalid = invalidFieldProps(id, errors[id]);
    return { ...invalid, "aria-describedby": [`${id}-help`, invalid["aria-describedby"]].filter(Boolean).join(" ") };
  };
  return (
    <div className="space-y-5 rounded-2xl border border-border bg-background p-4">
      <div className="space-y-2">
        <Label htmlFor="spot_limit" className="text-lg">{SPOT_LIMIT_LABEL}</Label>
        <Input
          id="spot_limit"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          className="max-w-40 text-lg"
          value={value.limit}
          onChange={(e) => onChange({ ...value, limit: e.target.value })}
          {...describe("spot_limit")}
        />
        <FieldError fieldId="spot_limit" message={errors.spot_limit} />
        <p id="spot_limit-help" className="text-base text-muted-foreground">{SPOT_LIMIT_HELP}</p>
      </div>
      {!repeats && (
        <div className="space-y-2">
          <Label htmlFor="reply_by" className="text-lg">{REPLY_BY_LABEL}</Label>
          <Input
            id="reply_by"
            type="datetime-local"
            className="text-lg"
            value={value.replyBy}
            onChange={(e) => onChange({ ...value, replyBy: e.target.value })}
            {...describe("reply_by")}
          />
          <FieldError fieldId="reply_by" message={errors.reply_by} />
          <p id="reply_by-help" className="text-base text-muted-foreground">{REPLY_BY_HELP}</p>
        </div>
      )}
    </div>
  );
}
