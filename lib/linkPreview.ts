import type { Metadata } from "next";
import { siteConfig } from "@/lib/config";

/**
 * What a chat app shows for any two42 link. Built from the site config
 * alone: a preview is fetched signed out, so it never names a church or a
 * group and never reads the request. The image comes from
 * app/opengraph-image.png and app/twitter-image.png; metadataBase makes
 * their URLs absolute on the canonical host.
 */
export function linkPreviewMetadata(): Pick<Metadata, "metadataBase" | "openGraph" | "twitter"> {
  const title = siteConfig.name;
  const description = siteConfig.description;
  return {
    metadataBase: new URL(siteConfig.url),
    openGraph: { siteName: siteConfig.name, type: "website", title, description },
    twitter: { card: "summary_large_image", title, description },
  };
}
