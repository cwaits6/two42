// Copied from lib/profileColumns.ts in the web app; keep the two in step.
// Every column the app reads off a profile row except the address, which is
// never read from the table: it comes from get_own_email() or
// profiles_directory, which apply the person's hide_email setting.
export const PROFILE_COLUMNS =
  "id, first_name, last_name, preferred_name, title, suffix, gender, role, avatar_url, phone, phone_mobile, phone_home, phone_work, bio, address_line1, address_line2, city, state, postal_code, birth_month, birth_day, birth_year, occupation, employer, phonetic_first_name, phonetic_last_name, work_email, website_url, website_kind, social_profiles, family_id, is_unlisted, hide_email, relationship, email_announcements, email_event_reminders, setup_completed, approved_at, approved_by, created_at, updated_at";
