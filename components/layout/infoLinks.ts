import { supportEmail } from "@/lib/config";

/**
 * Help, Privacy and Terms: in the account menu and on Settings, where a
 * signed-in person has no footer. Import on the server only: Help carries the
 * install's address, which the browser's copy of this module cannot read.
 */
export const INFO_LINKS = [
  { href: `mailto:${supportEmail()}`, label: "Help" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
] as const;
