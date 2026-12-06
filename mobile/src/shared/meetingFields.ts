// Copied from components/events/MeetingFieldsSection.tsx in the web app; keep the two in step.

export const LEAD_OPTIONS = ["5", "15", "30", "60"] as const;

export const LEAD_LABELS: Record<string, string> = {
  "5": "5 minutes",
  "15": "15 minutes",
  "30": "30 minutes",
  "60": "1 hour",
};

export type MeetingFieldErrors = { meeting_url?: string };

/** The meeting fields' own rules; empty when the meeting is valid or left out. */
export function meetingFieldErrors(
  meetingUrl: string,
  meetingId: string,
  passcode: string
): MeetingFieldErrors {
  const url = meetingUrl.trim();
  if (url && !/^https:\/\//i.test(url)) {
    return { meeting_url: "Enter a meeting link that starts with https://" };
  }
  if (!url && !meetingId.trim() && passcode.trim()) {
    return { meeting_url: "Enter a meeting link or a meeting ID to go with the passcode." };
  }
  return {};
}

/** Names Home only while the switch puts the Join button there. */
export function meetingIntro(isRecurring: boolean, showOnHome: boolean): string {
  if (isRecurring) return "One meeting for every date of this event.";
  return showOnHome
    ? "Members get a Join button on Home and the event page when it is time."
    : "Members get a Join button on the event page when it is time.";
}
