import type { Metadata } from "next";
import { siteConfig } from "@/lib/config";

/**
 * What a chat app shows for any two42 link. Fixed text, not the configurable
 * app name: a preview is fetched signed out, so it never names a church or a
 * group and never reads the request. The image comes from
 * app/opengraph-image.png and app/twitter-image.png; metadataBase makes
 * their URLs absolute on the canonical host.
 */
const PREVIEW_TITLE = "two42";
const PREVIEW_DESCRIPTION =
  "Software for a church's groups: one shared calendar, serving schedule, directory, announcements and prayer requests, with one sign-in for every member.";

export function linkPreviewMetadata(): Pick<Metadata, "metadataBase" | "openGraph" | "twitter"> {
  const title = PREVIEW_TITLE;
  const description = PREVIEW_DESCRIPTION;
  return {
    metadataBase: new URL(siteConfig.url),
    openGraph: { siteName: PREVIEW_TITLE, type: "website", title, description },
    twitter: { card: "summary_large_image", title, description },
  };
}
