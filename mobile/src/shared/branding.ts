// Copied from lib/branding.ts in the web app; keep the two in step.
// display_name is free text a church admin typed; control characters are stripped before it is shown.

export const CONTROL = /[\u0000-\u001F\u007F-\u009F]/g;
