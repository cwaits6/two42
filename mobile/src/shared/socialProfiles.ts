// Copied from lib/profile/socialProfiles.ts in the web app; keep the two in step.
/**
 * The extra contact details on a profile: social profiles, a website, a work
 * email and how to say a name. The database checks the same rules
 * (social_profiles_valid() and the profiles check constraints); these give the
 * form a plain message before it saves.
 */

export type SocialService =
  | "facebook"
  | "instagram"
  | "linkedin"
  | "x"
  | "youtube"
  | "tiktok"
  | "threads"
  | "snapchat"
  | "pinterest";

interface ServiceRule {
  service: SocialService;
  /** The service's own spelling. */
  name: string;
  /** Hosts a pasted link may use. Exact matches only, so look-alike hosts never pass. */
  hosts: readonly string[];
  /** Pulls the username out of a pasted link's path. */
  path: RegExp;
  username: RegExp;
  /** The canonical link is this plus the username. */
  prefix: string;
}

const SERVICES: readonly ServiceRule[] = [
  {
    service: "facebook",
    name: "Facebook",
    hosts: ["facebook.com", "www.facebook.com", "m.facebook.com"],
    path: /^\/([^/]+)\/?$/,
    username: /^(?!\.\.?$)[A-Za-z0-9.]{1,50}$/,
    prefix: "https://www.facebook.com/",
  },
  {
    service: "instagram",
    name: "Instagram",
    hosts: ["instagram.com", "www.instagram.com"],
    path: /^\/([^/]+)\/?$/,
    username: /^(?!\.\.?$)[A-Za-z0-9._]{1,30}$/,
    prefix: "https://www.instagram.com/",
  },
  {
    service: "linkedin",
    name: "LinkedIn",
    hosts: ["linkedin.com", "www.linkedin.com"],
    path: /^\/in\/([^/]+)\/?$/,
    username: /^[A-Za-z0-9_-]{2,100}$/,
    prefix: "https://www.linkedin.com/in/",
  },
  {
    service: "x",
    name: "X",
    hosts: ["x.com", "www.x.com", "mobile.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"],
    path: /^\/([^/]+)\/?$/,
    username: /^[A-Za-z0-9_]{1,15}$/,
    prefix: "https://x.com/",
  },
  {
    service: "youtube",
    name: "YouTube",
    hosts: ["youtube.com", "www.youtube.com", "m.youtube.com"],
    path: /^\/@([^/]+)\/?$/,
    username: /^[A-Za-z0-9._-]{3,30}$/,
    prefix: "https://www.youtube.com/@",
  },
  {
    service: "tiktok",
    name: "TikTok",
    hosts: ["tiktok.com", "www.tiktok.com"],
    path: /^\/@([^/]+)\/?$/,
    username: /^[A-Za-z0-9._]{2,24}$/,
    prefix: "https://www.tiktok.com/@",
  },
  {
    service: "threads",
    name: "Threads",
    hosts: ["threads.com", "www.threads.com", "threads.net", "www.threads.net"],
    path: /^\/@([^/]+)\/?$/,
    username: /^[A-Za-z0-9._]{1,30}$/,
    prefix: "https://www.threads.com/@",
  },
  {
    service: "snapchat",
    name: "Snapchat",
    hosts: ["snapchat.com", "www.snapchat.com"],
    path: /^\/add\/([^/]+)\/?$/,
    username: /^[A-Za-z0-9._-]{3,15}$/,
    prefix: "https://www.snapchat.com/add/",
  },
  {
    service: "pinterest",
    name: "Pinterest",
    hosts: ["pinterest.com", "www.pinterest.com"],
    path: /^\/([^/]+)\/?$/,
    username: /^[A-Za-z0-9_]{3,30}$/,
    prefix: "https://www.pinterest.com/",
  },
];

/** The nine services, in the order every list shows them. */
export const SOCIAL_SERVICES: readonly { service: SocialService; name: string }[] = SERVICES.map(
  ({ service, name }) => ({ service, name }),
);

/** As stored: one username per service. */
export type SocialProfiles = Partial<Record<SocialService, string>>;

/** One profile as profiles_directory returns it, with the link built on the server. */
export interface SocialProfileLink {
  service: SocialService;
  name: string;
  username: string;
  url: string;
}

function rule(service: SocialService): ServiceRule {
  return SERVICES.find((s) => s.service === service) as ServiceRule;
}

export function isSocialService(value: string): value is SocialService {
  return SERVICES.some((s) => s.service === value);
}

export function socialServiceName(service: SocialService): string {
  return rule(service).name;
}

/**
 * A typed username or a pasted profile link, as the username to store. A link
 * is taken only over https on the service's own domain.
 */
export function parseSocialProfile(
  service: SocialService,
  input: string,
): { username: string } | { error: string } {
  const r = rule(service);
  const value = input.trim();
  if (!value) return { error: "Type a username or paste a link." };

  let username: string;
  if (/[/:]/.test(value)) {
    const offDomain = {
      error: `That link isn't on ${r.name}. Paste a link that starts with ${r.prefix}, or type the username.`,
    };
    let url: URL;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
    } catch {
      return offDomain;
    }
    if (url.protocol !== "https:" || url.username || url.password || url.port) return offDomain;
    if (!r.hosts.includes(url.hostname.toLowerCase())) return offDomain;
    const id = service === "facebook" && url.pathname === "/profile.php" ? url.searchParams.get("id") : null;
    const match = id ?? r.path.exec(url.pathname)?.[1];
    if (!match) {
      return { error: `That link isn't a ${r.name} profile. Paste a link that starts with ${r.prefix}, or type the username.` };
    }
    username = match;
  } else {
    username = value.replace(/^@/, "");
  }

  if (!r.username.test(username)) return { error: `That username won't work on ${r.name}.` };
  return { username };
}

/** The same links profiles_directory builds, for a preview of unsaved changes. */
export function socialProfileLinks(profiles: SocialProfiles | null | undefined): SocialProfileLink[] {
  if (!profiles) return [];
  return SERVICES.flatMap((r) => {
    const username = profiles[r.service];
    return username && r.username.test(username)
      ? [{ service: r.service, name: r.name, username, url: r.prefix + username }]
      : [];
  });
}

const WEBSITE = /^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(:[0-9]{1,5})?([/?#]\S*)?$/;

/** Null when the address can be saved. */
export function websiteError(input: string): string | null {
  const value = input.trim();
  if (!value) return "Type a website address.";
  if (!value.startsWith("https://")) return "Use an address that starts with https://.";
  if (value.length > 500 || !WEBSITE.test(value)) return "That isn't a website address.";
  try {
    new URL(value);
  } catch {
    return "That isn't a website address.";
  }
  return null;
}

/** The domain shown in the directory, without a leading www. */
export function websiteDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

export type WebsiteKind = "website" | "business";

/** The word shown with the link; a null kind reads as Website. */
export function websiteLabel(kind: string | null | undefined): string {
  return kind === "business" ? "Business" : "Website";
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Null when the work email can be saved. */
export function workEmailError(input: string): string | null {
  const value = input.trim();
  if (!value) return "Type a work email.";
  if (value.length > 254 || !EMAIL.test(value)) return "That isn't an email address.";
  return null;
}

/** A mailto: link that opens a message to the address alone; a ? or # in it would otherwise start the message fields. */
export function mailtoHref(address: string): string {
  return `mailto:${encodeURIComponent(address).replace(/%40/g, "@")}`;
}

/** How to say a name, as the one line shown under it; null when neither half is set. */
export function sayNameLine(first: string | null | undefined, last: string | null | undefined): string | null {
  const parts = [first?.trim(), last?.trim()].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}
