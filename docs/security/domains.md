# Hosts — the app host, the public host, no per-org web domains

The app serves all signed-in traffic from one canonical host, the
`NEXT_PUBLIC_SITE_URL` host (`app.two42.io` in production). An optional public
host, `NEXT_PUBLIC_LANDING_URL` (`two42.io` in production), serves only the
landing page, Privacy and Terms. Org subdomains (`<slug>.two42.io`) and tenant
custom web domains are retired. The tenancy rules this sits inside are in
[`tenancy-model.md`](tenancy-model.md).

| | App | Public pages | Docs |
|--|--|--|--|
| Production | `app.two42.io` | `two42.io` | `docs.two42.io` |
| Staging | the `STAGING_ALIAS` address on `vercel.app` | none | none |

A self-hosted install leaves `NEXT_PUBLIC_LANDING_URL` unset, and its one
host serves everything, as before the split.

This page is about **web hosting**. Per-org **email sending** domains
(`org_email_domains`, `organizations.custom_email_domain_enabled`, the
`SENDING_DOMAIN` gate in `lib/email/identity.ts`) are a separate mechanism
and are unaffected. Their admin surface — the Admin › Settings tile,
`/admin/settings/email` and the `/api/admin/email-domain` routes — is hidden
behind `CUSTOM_SENDING_DOMAINS_ENABLED` in `lib/email/sendingDomains.ts`,
which stays `false` until there is a paid tier: a custom domain only changes
the part of the `From:` address after the `@`, and keeping it working means a
volunteer admin adding and maintaining SPF, DKIM and DMARC records — the most
support-heavy thing we could hand them, for a benefit that matters mainly to
large orgs. If it ships, it is a paid-tier feature. On the hosted service
every email leaves from the platform address, with the org's name as the
display name and the org's `reply_to` for replies. The schema, the
`SENDING_DOMAIN` gate and its edge-function mirror, the pgTAP suite and the
platform operator's per-org toggle are untouched, so flipping the flag
re-enables the surface without a migration.

## How a request finds its org

The request host never names an org.

| Caller | Org comes from |
|--------|----------------|
| Authenticated | `profiles.org_id` via `app_current_org_id()` — independent of hostname |
| Anonymous, token link | The token's own row, read on the service client: `/setup-account` (signup token), `/join/family/[token]` (family invite), `/serving/go` and `/api/serving/unsubscribe` (HMAC-validated serving token), `/join/[token]` (group invite) |
| Anything else anonymous | Resolves no org (fail closed): `app_request_org_id()` is NULL, so every org-owned read returns no rows and every write is refused |

## The expected-host check

`lib/supabase/middleware.ts` runs `isExpectedHost()` (`lib/org.ts`) on the
normalized `Host` before any client is built or any route runs. It accepts:

- the `NEXT_PUBLIC_SITE_URL` host — the canonical host;
- the `NEXT_PUBLIC_LANDING_URL` host, when set — the public host;
- `localhost` and `127.0.0.1` — local dev;
- `*.vercel.app` — Vercel deployment URLs, the staging address among them.

Every other host gets a bare `404` and no app response. The set is closed
and static: nothing in the database can widen it. The host never names an
org. The one thing it changes is the public-host rule below.

## The public host

On the public host, `publicHostRedirect()` (`lib/publicHost.ts`) serves `/`,
`/privacy`, `/terms` and the files they load (`/_next/`, `/_vercel/`, and
icons, images and text files by extension; never anything under `/api/`).
Every other path answers one permanent redirect (308) to the same path and
query on the canonical host, so invite links, calendar feeds, sign-in links
and bookmarks sent before the app moved keep working, and a POST keeps its
method and body. The target is the canonical origin with the request's path
and query appended, never a URL resolved from the request, so a path such as
`//evil.example` stays a path on the canonical host. The rule is a single
check with no list of old links, and can be removed once old links are no
longer in use.

Session cookies are host-scoped (no `Domain=` attribute; pinned by
`lib/supabase/middleware.test.ts`), so they are never sent to the public host
or any other subdomain. Moving the app to its own host signs everyone out
once.

## Staging

Staging is a Vercel deployment aliased to the `STAGING_ALIAS` address, built
from `main` with Vercel's Preview environment, against its own Supabase
project and Resend key, with test data only, never a copy of production. Vercel Authentication refuses
every signed-out request, and the staging deploy fails if a signed-out request
is served. `NEXT_PUBLIC_STAGING=1` adds `X-Robots-Tag: noindex` in `proxy.ts`
and a "Staging" banner on every page.

## Emailed links

Every link the platform mails is built on the canonical host, never the
public host: `siteConfig.url` in the app, the `SITE_URL` function secret in
the cron edge functions (`send-event-reminders`, `send-serving-reminders`,
`send-supper-reminders`). `SITE_URL` must be set to the canonical origin; its
in-code fallback is `https://two42.io`, which the public-host rule
redirects to the app host. The calendar feed links and the
password-reset return address use the browser's origin, which is always the
canonical host: the pages that build them are never served on the public
host.

The link-preview image a chat app fetches is also addressed on the canonical
host, on every page of both hosts: the root metadata sets `metadataBase` to
`siteConfig.url` (`lib/linkPreview.ts`). The image and the preview text are
two42's own and fixed, never a church's.

The phone app opens these links through
`/.well-known/apple-app-site-association`, served on the canonical host
only. The public host redirects that path like any other, and iOS refuses an
association behind a redirect, so a link on the public host always opens the
web. The phone app's `associatedDomains` names the host of its
`EXPO_PUBLIC_API_URL`, which must be the canonical origin; the file answers
404 until `APPLE_TEAM_ID` is set.

On Android the file is `/.well-known/assetlinks.json`, under the same rule:
served on the canonical host only, since Google refuses one behind a
redirect, and the app's link filter names the host of its
`EXPO_PUBLIC_API_URL`. It answers 404 until `ANDROID_CERT_FINGERPRINTS` is
set, and when any fingerprint in it is malformed. It lists the store build
only. The development build is signed with Android's public debug key, so
listing that key would let anyone build an app that takes these links, with
the invite and setup tokens in them.

## What was removed

- The `org_domains` registry, its `org_domain_status` enum and the
  `org_domain_worker_events` outcome log are retired from use
  (`20260920000000_retire_org_domains.sql`) and still await their drop; the
  `app_org_slug_for_host()` resolver went with `organizations.slug`
  (`20261028000000_drop_org_slug.sql`).
- The `attach-org-domains` edge function, its pg_cron job, and its Vercel
  API client.
- The org-admin custom-domain page and API, and the `/platform/domains`
  operator surface.
- Subdomain and custom-domain classification in middleware, and the
  per-org link-origin selection.

## Operator steps after deploy

These are remote project configuration; nothing in the repo performs them.

1. **Supabase Auth redirect allowlist** (dashboard → Authentication → URL
   configuration): remove `https://*.two42.io/**`, leaving
   `https://two42.io/**`, `https://app.two42.io/**` (see "Moving the app to
   its own host" below) and the localhost dev entry. Confirm no
   custom-domain callback entry remains.
2. **Delete the deployed `attach-org-domains` function.** CI no longer
   deploys it, which does not remove the copy already deployed. Its cron job
   is unscheduled by the migration, so it is inert until deleted.
3. **Remove the function secrets only that worker read**:
   `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`, `PLATFORM_APEX`.
4. **Confirm the `SITE_URL` function secret** is the canonical origin.
5. **Vercel project → Settings → Domains**: remove the wildcard
   `*.two42.io` entry and any tenant custom domain still attached.
6. **Vercel env**: `NEXT_PUBLIC_PLATFORM_APEX`,
   `NEXT_PUBLIC_VERCEL_CNAME_TARGET` and `NEXT_PUBLIC_VERCEL_APEX_A_RECORD`
   are no longer read and can be deleted.

## Moving the app to its own host

Remote configuration, done once by the operator around the first release that
carries the split:

1. Before that release: in the Vercel project's Production variables set
   `NEXT_PUBLIC_SITE_URL=https://app.two42.io` and
   `NEXT_PUBLIC_LANDING_URL=https://two42.io`; both are built into the app.
   Add `https://app.two42.io/**` to the Supabase Auth redirect URLs, keeping the
   `two42.io` entries.
2. Merge the release pull request. The release deploy builds from the tag.
3. Right after: set the Supabase Auth Site URL and the `SITE_URL` function
   secret to `https://app.two42.io`. A link sent in between still works,
   through the redirect.
4. Once `app.two42.io` serves the app, remove the wildcard `*.two42.io`
   domain from the Vercel project.
