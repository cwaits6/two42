/** The link as a calendar subscription, which iOS hands to Calendar. */
export function webcalUrl(url: string): string {
  return url.replace(/^https?:/, "webcal:");
}

export const CALENDAR_LINK = {
  title: "Calendar link",
  about:
    "Add your suppers to your calendar app. The link is yours alone: it shows the address of each supper, so don't share it. Moved suppers update on their own.",
  get: "Get calendar link",
  reset: "Reset link",
  open: "Open in calendar app",
  resetTitle: "Reset your calendar link?",
  resetDescription:
    "Your old link stops working, and calendars using it lose your suppers. You'll get a new link to add.",
  resetDone: "New link made. Add it to your calendar app.",
} as const;
