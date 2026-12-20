// Copied from components/profile/moreDetailsForm.ts in the web app; keep the two in step.
import {
  SOCIAL_SERVICES,
  isSocialService,
  parseSocialProfile,
  websiteError,
  workEmailError,
  type SocialProfiles,
  type SocialService,
  type WebsiteKind,
} from "@/shared/socialProfiles";

/** Each detail is null until the person adds it. */
export interface MoreDetailsState {
  sayName: { first: string; last: string } | null;
  workEmail: string | null;
  website: { url: string; kind: WebsiteKind } | null;
  /** A row added but not yet given a service has a null service. */
  social: { key: number; service: SocialService | null; value: string }[];
}

export interface MoreDetailsColumns {
  phonetic_first_name: string | null;
  phonetic_last_name: string | null;
  work_email: string | null;
  website_url: string | null;
  website_kind: WebsiteKind | null;
  social_profiles: SocialProfiles | null;
}

/** Keyed by the id of the field each message belongs beside. */
export type MoreDetailsErrors = Record<string, string>;

export const SAY_NAME_HELP_LEAD = "For names people often get wrong, like";
export const SAY_NAME_EXAMPLE = "Siobhan: shi-VAWN";

export function moreDetailsFromProfile(profile: Partial<MoreDetailsColumns>): MoreDetailsState {
  const social = profile.social_profiles ?? {};
  return {
    sayName:
      profile.phonetic_first_name || profile.phonetic_last_name
        ? { first: profile.phonetic_first_name ?? "", last: profile.phonetic_last_name ?? "" }
        : null,
    workEmail: profile.work_email ?? null,
    website: profile.website_url
      ? { url: profile.website_url, kind: profile.website_kind === "business" ? "business" : "website" }
      : null,
    social: SOCIAL_SERVICES.flatMap(({ service }, key) => {
      const username = social[service];
      return username ? [{ key, service, value: username }] : [];
    }),
  };
}

/** The services a row may pick: its own and any not yet added. */
export function servicesFor(state: MoreDetailsState, service: SocialService | null) {
  const taken = new Set(state.social.map((row) => row.service).filter((s) => s && s !== service));
  return SOCIAL_SERVICES.filter((s) => !taken.has(s.service));
}

export const socialFieldId = (key: number) => `social_${key}`;
export const socialServiceId = (key: number) => `social_service_${key}`;

/** The columns to write, or the messages to show. A blank detail is saved as removed. */
export function moreDetailsUpdates(
  state: MoreDetailsState,
): { columns: MoreDetailsColumns; errors: MoreDetailsErrors } {
  const errors: MoreDetailsErrors = {};

  const first = state.sayName?.first.trim() ?? "";
  const last = state.sayName?.last.trim() ?? "";
  if (first.length > 100) errors.phonetic_first_name = "Use 100 characters or fewer.";
  if (last.length > 100) errors.phonetic_last_name = "Use 100 characters or fewer.";

  const workEmail = state.workEmail?.trim() ?? "";
  const workEmailMessage = workEmail ? workEmailError(workEmail) : null;
  if (workEmailMessage) errors.work_email = workEmailMessage;

  const websiteUrl = state.website?.url.trim() ?? "";
  const websiteMessage = websiteUrl ? websiteError(websiteUrl) : null;
  if (websiteMessage) errors.website_url = websiteMessage;

  const social: SocialProfiles = {};
  for (const row of state.social) {
    if (!row.value.trim()) continue;
    if (!row.service || !isSocialService(row.service)) {
      errors[socialServiceId(row.key)] = "Choose a service.";
      continue;
    }
    const parsed = parseSocialProfile(row.service, row.value);
    if ("error" in parsed) errors[socialFieldId(row.key)] = parsed.error;
    else social[row.service] = parsed.username;
  }

  return {
    columns: {
      phonetic_first_name: first || null,
      phonetic_last_name: last || null,
      work_email: workEmail || null,
      website_url: websiteUrl || null,
      website_kind: websiteUrl ? (state.website?.kind ?? "website") : null,
      social_profiles: Object.keys(social).length ? social : null,
    },
    errors,
  };
}

// A check the database refused, by its constraint name, for a form that skipped
// its own check. The message names the field the constraint guards.
const CONSTRAINT_FIELDS: Record<string, [string, string]> = {
  profiles_work_email_check: ["work_email", "That isn't an email address."],
  profiles_website_url_check: ["website_url", "Use an address that starts with https://."],
  profiles_phonetic_first_name_check: ["phonetic_first_name", "Use 100 characters or fewer."],
  profiles_phonetic_last_name_check: ["phonetic_last_name", "Use 100 characters or fewer."],
};

export function moreDetailsDatabaseError(error: { code?: string; message?: string } | null): MoreDetailsErrors | null {
  if (error?.code !== "23514" || !error.message) return null;
  for (const [constraint, [field, message]] of Object.entries(CONSTRAINT_FIELDS)) {
    if (error.message.includes(constraint)) return { [field]: message };
  }
  return null;
}
