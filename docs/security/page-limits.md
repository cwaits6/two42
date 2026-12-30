# Page limits: what a page may load, send and ask for

Every page of the website carries two headers that a browser enforces. They
limit what code on the page could do if some of it were not two42's own. This
matters most for passkeys, which sign people in and open their Messages backup
on the same address as the website.

## Where the limits are

| Limit | Built in | Set by |
|---|---|---|
| What a page may load and send to (`Content-Security-Policy`) | `contentSecurityPolicy()` in `lib/security/pageLimits.ts` | `lib/supabase/middleware.ts`, on every page, with a new nonce each time |
| The same, for an address that ends like a picture's | `ASSET_PATH_CSP` in the same file | `next.config.ts` |
| What a page may ask the browser for (`Permissions-Policy`) | `PERMISSIONS_POLICY` in the same file | `next.config.ts`, on every address |
| No website code asks a passkey for a secret | `scripts/check-passkey-secret.mjs` | The **Lint** job on every pull request, or `npm run guard:passkeys` |

`proxy.ts` skips addresses that end in `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`
or `.webp`, because most are files. A page's address can end that way too, such
as `/join/x.png`, so those addresses get a fixed policy that runs no script and
sends nothing. The few other addresses it skips, under `/_next/static`,
`/_next/image` and `/favicon.ico`, are files or the "Not found" page.

## What a page may load and send to

| Kind | Allowed |
|---|---|
| Scripts | two42's own files, and inline scripts with the page's nonce. No other host |
| Styles | two42's own, and inline styles |
| Pictures | two42, the deployment's own Supabase project, lesson thumbnails from `img.youtube.com`, and pictures the page made itself (`data:`, `blob:`) |
| Fonts | two42's own, and the calendar's inline icon font |
| Sending data | two42, and the deployment's own Supabase project over `https` and `wss` |
| Frames | Lesson videos from `www.youtube-nocookie.com` |
| Workers, plugins | None |
| Being framed by another site | Never |

The Supabase project is the one in `NEXT_PUBLIC_SUPABASE_URL`, never a
wildcard: `*.supabase.co` would let a page send data to anyone's project. A
missing or malformed address adds nothing.

`next dev` also allows `'unsafe-eval'`, which React's development build needs,
and addresses on this computer. It loads no outside script either.

Every page has the same list. Next.js moves between pages without loading a new
document, and a document keeps the policy it was loaded with, so a shorter list
on the sign-in page would stop lesson videos after signing in.

Address suggestions and event maps come from Google, but only two42's server
asks Google (`lib/events/locationLookup.ts`). The page gets the suggestions as
data and the map as a picture.

## Add a source

1. Prefer a route on two42's own server that asks the outside service.
2. If the page must reach it directly, add the exact origin to one directive in
   `lib/security/pageLimits.ts`. Never add a wildcard, and never add an outside
   host to `script-src`.
3. The tests in `lib/security/pageLimits.test.ts` and
   `lib/supabase/middleware.test.ts` hold the whole list, and fail until you
   add it there too.
4. Update the table above, and the Privacy policy
   ([`docs/legal/README.md`](../legal/README.md)).

## Allow a page to use a passkey

`PASSKEY_PAGES` in `lib/security/pageLimits.ts` names the pages that may ask for
one, and what each may do:

| Page | May |
|---|---|
| `/login` | Use a passkey |
| `/add-passkey`, `/settings/passkeys` | Make one |

`publickey-credentials-get=()` and `publickey-credentials-create=()` apply to
every other address.

When another page starts to use one, give that address alone its own
`Permissions-Policy` in `next.config.ts`, after the one for every address, with
`(self)` for the feature it uses. Then:

- Open the page with a full page load, not a Next.js link. The limit belongs to
  the loaded document, so moving there from another page keeps the other page's
  limit, and moving on from it carries its permission along. A redirect that
  Next.js follows without loading a document does the same, so
  `components/layout/PasskeyPageBoundary.tsx` loads a page again when someone
  got to or left a passkey page that way.
- Leave the rest of the list as it is, and add the address to the test.

A page may sign someone in with a passkey. It must not ask for the secret the
passkey can hold (the WebAuthn PRF extension), which opens a Messages backup.

## What the limits can't prevent

- **Code inside two42's own files.** A script that gets into two42's own code,
  or into a package it is built with, runs with the page's rights. It can read
  the page, act as the signed-in person, send data to two42's own services, or
  open another address with data in it.
- **Inline styles.** They stay allowed, because the calendar and the menus
  write them.
- **Browsers without these features.** A browser that doesn't know the passkey
  features in `Permissions-Policy` ignores them, and any page can then ask.
- **Other places.** The limits cover the web app. They don't cover the phone
  apps, the docs site, a YouTube video's own frame, or another site on a
  related address.
- **What the secret check can't see.** It reads the names in two42's own
  source. It doesn't see inside packages, names built while the page runs,
  names inside a longer string such as JSON, or options a server sends.
