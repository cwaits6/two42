# two42 — Design System

A living design system for two42. Changes come via PR. When guidance conflicts, precedence is: the maintainer's explicit words → this document → the project's existing tokens.

---

## Brand

**Name:** two42 — always lowercase. It reads aloud as "two forty-two" → **Acts 2:42** (the early church: teaching, fellowship, breaking bread, and prayer). The reference is carried by how the name is said; there is no literal colon.

**What it is:** software for church **connection groups**. Each **church is an organization** that contains its **groups**. Open source under **AGPL-3.0** and self-hostable; the hosted service is the business. Every feature is open — nothing is gated behind a paid tier.

**Voice:** quiet and confident — plain, functional copy, verb+noun labels, one primary action per screen, nothing explained twice; no salesy subtitles or cute metaphors. Warmth is reserved for empty states and first-run moments. It is a modern product for the people in a connection group, not a tool for developers or administrators: anyone in the group should be able to use it without help, so type stays large, contrast high, and touch targets generous — without the UI feeling dated. See [Accessibility floor](#accessibility-floor).

---

## Wordmark

Canonical assets are outlined SVGs in [`public/brand/`](../../public/brand) — Fraunces converted to vector paths, so the mark never silently falls back to a system font.

- **Lockup:** `two` (lowercase word) + `42` (numeral), read together as "two forty-two."
- **The `42` is the focal element — set apart by color, not weight.** `two` and `42` share one weight (Fraunces ≈ 580, `-0.02em` tracking, display optical size); the `42` carries the accent color while `two` takes the ink color. The canonical SVGs are generated this way.
- **Typeface:** Fraunces (variable display serif, high-contrast, display optical size).

| File | Use |
|---|---|
| `two42-wordmark.svg` | Espresso `two` + Clay `42` — **light** backgrounds |
| `two42-wordmark-dark.svg` | Warm Paper `two` + Clay `42` — **dark** backgrounds |
| `two42-mark.svg` | the `42` tile (white on a Clay ground, rounded square) — favicon, avatar, app icon |

**Rules**
- Never re-typeset the wordmark in a live font — ship the SVG.
- Clearspace: keep at least the height of the `4` clear on all sides.
- Minimum wordmark width ≈ 96px; below that, use the tile.
- Don't recolor beyond the provided light/dark variants; don't stretch, skew, outline, or add effects.

---

## Typography

| Role | Typeface |
|---|---|
| Wordmark / display / headings | **Fraunces** (variable serif) — warmth + authority |
| UI / body | **Inter** (variable sans) — legible from captions to headers |
| Data / mono | **JetBrains Mono** — tabular numerals |

Fraunces and Inter load via `next/font/google`.

**Case** — Capitals set in CSS are allowed for a short label that names a section of a page, a few words above its content, such as "About this event" on the event page or a list heading on Serving. Form labels stay in sentence case: the sign-in form's label reads "Email", not "EMAIL".

---

## Color

Warm and earthen — deliberately not the church-tech default blue. Four brand colors, taken directly from the "The Table" wordmark study:

| Name | Hex | Role |
|---|---|---|
| **Clay** | `#B85C38` | primary accent — primary **fills**: buttons, active-nav borders, bars, and the `42` on light grounds. Never text on a light ground (3.93:1 on Warm Paper): text uses deep clay `#8A4227` (`text-brand-primary-text`, 6.3:1 on Warm Paper, 6.8:1 on card, 6.0:1 on brand-warm). Hovered primary fills use `#A65332` (`bg-brand-primary-hover`, 5.4:1 with white text). |
| **Marigold** | `#E8A33D` | secondary highlight — fills and bars. Never text on a light ground (about 2:1): eyebrows, badges, and warnings use `#7A5411` (`text-brand-accent-text`, 5.9:1 on Warm Paper) |
| **Espresso** | `#2A211A` | ink on light grounds / the ground of a band that stays dark in both modes |
| **Warm Paper** | `#F4EEE2` | light-mode ground / text on an Espresso band |

Semantic colors (success / warning / danger) are separate from these four. The destructive red `#B42318` (`--destructive`) is chosen as *text*: it holds 4.5:1 on Warm Paper (5.7:1), card (6.2:1), brand-warm (5.4:1), and on its own 10% tint over brand-warm (4.6:1), so form errors and the destructive Button variant read on every light ground. The destructive Button hovers to the solid red with white text (6.6:1), not a deeper tint: a 20% tint drops the red text to 3.9:1 on brand-warm.

Clay (the primary accent) is the one color a tenant can override (see [Theming](#theming-multi-tenant)).

### Dark mode

The website and the iPhone app each have an **Appearance** setting with **System** (the default), **Light** and **Dark**. System follows the device's own light or dark setting and changes with it while the page or app is open. The choice is kept on the device, never in the database: `localStorage` (`pref-appearance`, absent for System) on the web, the phone's secure store in the app. Emails are light only.

Both use one dark palette:

- Dark grounds are neutral: near-black and greys with no color cast. The dark palette is not the light one inverted.
- Clay and Marigold are the same fills in both modes, and in dark they are the only color on the page besides a group's color, errors and success. They appear only where they mean something: main buttons, the selected tab, your own messages, links, birthdays and what's new. Text and tints have their own dark values.
- A group's color is chosen by a leader and is the same in both modes.

Each token has a light and a dark value. The app's `mobile/src/theme/palette.ts` holds them and must match this table; the contrast each dark pair is held to is in [IPHONE-APP.md](IPHONE-APP.md).

| Token | Light | Dark | Use |
|---|---|---|---|
| `clay` | `#B85C38` | `#B85C38` | Fill: primary button, today |
| `clayPressed` | `#A65332` | `#A65332` | Fill: pressed primary button |
| `clayText` | `#8A4227` | `#F0A586` | Text, icons and tints in Clay |
| `clayTint` | `#F3D3C2` | `#3A231A` | Soft Clay ground: photo placeholder, chosen row |
| `clayDeep` | `#5E2A16` | `#F6D9C9` | Text on `clayTint` |
| `marigold` | `#E8A33D` | `#E8A33D` | Fill and accent |
| `marigoldText` | `#7A5411` | `#F0B95E` | Text in Marigold |
| `espresso` | `#2A211A` | `#F2F2F3` | Primary text; fill of the chosen segment or day |
| `onEspresso` | `#FFFFFF` | `#0A0A0B` | Text on an `espresso` fill |
| `subtle` | `#4A3F35` | `#D1D1D6` | Secondary text |
| `muted` | `#5C5044` | `#A7A7AD` | Tertiary text |
| `paper` | `#F4EEE2` | `#0A0A0B` | Page ground |
| `card` | `#FBF7F0` | `#1C1C1E` | Cards and row groups |
| `panel` | `#F3E7D9` | `#262628` | Raised or grouped ground |
| `sunken` | `#ECE3D5` | `#000000` | Recessed ground |
| `field` | `#FFFFFF` | `#141415` | Text field ground |
| `hairline` | `#DED3C3` | `#75757B` | Dividers and borders |
| `danger` | `#B42318` | `#FF8F85` | Error text, destructive actions |
| `dangerTint` | `#F7DEDB` | `#3D1C1A` | Ground behind an error |
| `success` | `#2F6E45` | `#86D6A0` | Success and live text |
| `successTint` | `#DDEBDF` | `#17301F` | Ground behind a success |
| `white` | `#FFFFFF` | `#FFFFFF` | Text on a Clay fill or a group's color |
| `glass` | `rgba(255,255,255,0.8)` | `rgba(28,28,30,0.82)` | Not for navigation, which is the system's glass |
| `scrim` | `rgba(42,33,26,0.25)` | `rgba(0,0,0,0.5)` | Dimming behind an overlay |

**On the web** the dark values are a second set of values for the existing tokens, in the `html.dark` block of `app/globals.css`. A page is written once, with tokens, and not with a `dark:` variant for color. The one exception is the landing page's product mock-ups, whose panels are fixed colors and name their dark ground with `dark:`.

| Web token | Dark value | Palette token |
|---|---|---|
| `--background`, `--sidebar` | `#0A0A0B` | `paper` |
| `--card`, `--popover` | `#1C1C1E` | `card` |
| `--muted`, `--brand-warm`, `--brand-bg-muted` | `#262628` | `panel` |
| `--foreground` | `#F2F2F3` | `espresso` |
| `--muted-foreground` | `#A7A7AD` | `muted` |
| `--secondary` / `--secondary-foreground` | `#3A231A` / `#F6D9C9` | `clayTint` / `clayDeep` |
| `--brand-primary-text` | `#F0A586` | `clayText` |
| `--brand-accent-text` | `#F0B95E` | `marigoldText` |
| `--brand-success` | `#86D6A0` | `success` |
| `--destructive` / `--destructive-foreground` | `#FF8F85` / `#0A0A0B` | `danger` / `onEspresso` |
| `--input` | `#75757B` | `hairline`: the edge of a control, 3:1 |
| `--border` | `#3D3D40` | web only: a decorative divider, kept quiet |
| `--brand-bg-light` | `#3A2C12` | web only: the Marigold tint |
| `--primary`, `--accent`, `--brand-accent` | unchanged | `clay`, `marigold`: the same fills in both modes |

- **No flash.** The inline script in `app/layout.tsx` (`DISPLAY_PREFS_SCRIPT` in `lib/appearance.ts`) sets the `dark` class on `<html>` in `<head>`, before the body paints, from the saved choice or the device's setting. `components/ui/useAppearance.ts` keeps the class in step afterwards.
- **Brand tokens are runtime variables.** `--color-brand-*` in `@theme` point at `--brand-*` variables declared in `:root` and `html.dark`. A literal in `@theme inline` is compiled into every utility, where neither mode could change it.
- **Three colors stay the same in both modes on purpose:** `brand-navy` and `brand-on-navy` (an Espresso band and its text: the footer, the sign-in verse panel, the landing page's dark panels) and `brand-clay-deep` (deep Clay as a fill under white text). Use these, not `bg-foreground text-background`, for a band that should stay dark.
- **Text on Marigold** is `text-accent-foreground`, and a darkening overlay on a Clay fill is `bg-brand-navy/NN`. `text-foreground` and `bg-foreground` flip with the mode.
- **The wordmark** swaps to `two42-wordmark-dark.svg`.
- **Measured:** `app/darkTokens.test.ts` holds every text and ground pair above to 4.5:1, edges and icons to 3:1, and the shared values to `mobile/src/theme/palette.ts`.

---

## Theming (multi-tenant)

Tokens come in two layers.

**1. Product tokens — fixed.** Defined as CSS custom properties in `app/globals.css` (`@theme`): the Fraunces wordmark, shell chrome, structural neutrals, spacing, radii, and semantic colors. Not overridable by a tenant.

**2. Tenant tokens — per-org.** The **`organizations.branding`** (jsonb) column (Phase 1, #210) is read at runtime since Phase 3 (#212) by `lib/branding.ts`, which falls back per-key to the platform defaults — an invalid `accent` must never discard a valid `display_name`. Validation is per-key and uneven; the table records what each key actually gets:

| Key | Meaning | Validation in `resolveBranding()` |
|---|---|---|
| `display_name` | the church/group name shown within their space (tab title, email sender name) | non-empty after trim; C0/C1 control characters stripped (it reaches `From:` and `Subject:` headers) |
| `accent` | a single accent color; drives `--color-brand-primary` **and** the shadcn `--primary` / `--ring` / `--sidebar-primary` / `--sidebar-ring` | strict 6-digit hex — the CSS-injection guard for the `<style>` block and every inline `style=""` in `lib/email/*`. The `/platform` write path additionally enforces ≥ 4.5:1 contrast via `validateAccent()` (see below) |
| `reply_to` | the org's Reply-To address on outbound email (the From: *domain* is separate — platform-wide unless the org has a verified claimed sending domain, see `org_email_domains` / `SENDING_DOMAIN` in AGENTS.md) | conservative address shape, ≤ 254 chars; anything else falls back to no Reply-To |

**Contrast is enforced on `accent` at the write path (#319).** `--primary` is paired with a hardcoded `--primary-foreground: #FFFFFF` in `app/globals.css`, so a light accent would yield white-on-light on every primary button — `#FFFF00` scores about 1.07:1. `validateAccent()` (`lib/branding.ts`, math in `lib/contrast.ts`) therefore rejects any accent below 4.5:1 against `#FFFFFF` at the `/platform` branding write path. The read path deliberately does **not** check contrast at all: `resolveBranding()` enforces only the hex shape, so a low-contrast accent already sitting in the column keeps rendering rather than 500ing a page or silently swapping to the platform default. That is the accepted consequence of enforcing at the write path only — the check is not retroactive, so any value stored before #319 stays as-is until it is re-saved. Deriving a per-accent foreground remains the right long-term fix for the read side. **Accepted limit:** the ratio is measured against white, not Warm Paper `#F4EEE2` — Clay itself scores 3.93:1 on Warm Paper, which is exactly why deep clay `#8A4227` (`text-brand-primary-text`) is the text-safe variant on light grounds; enforcing against Warm Paper would reject the platform's own default accent.

**The hover fill is derived, not validated.** Primary buttons hover to a *solid* darker shade: `--primary-hover` in `app/globals.css` is `color-mix(in srgb, var(--primary) 90%, black)`, so the browser derives it from whatever `--primary` the root layout wrote for the org, and `bg-brand-primary-hover` reads it (the shadcn `Button` `default` variant uses it). Darkening strictly lowers luminance, so an accent that passed the write-path guard yields a hover that scores higher against white than the accent itself — Clay `#B85C38` (4.54:1) hovers as `#A65332` (5.38:1), and an accent sitting exactly on the floor hovers at about 5.3:1 (`lib/contrast.test.ts` pins both the declaration and that property). The earlier 90% *alpha* composite went the other way (3.84:1 over a white card), which is why no `hover:bg-*/90` survives on a primary fill. No tenant-supplied value reaches the hover beyond the `accent` in `--primary`, which is contrast-checked only at the write path — an accent stored before #319 reaches the hover unchecked, the same as it reaches `--primary`.

**In dark mode the accent is lifted only when it has to be.** A dark accent such as a navy passes the write-path guard and then disappears against a dark ground. `accentOnDark()` (`lib/contrast.ts`) returns the accent unchanged when it already holds 3:1 on the lightest dark ground (`#262628`), and otherwise mixes it toward white just far enough to reach 3:1. Stopping there keeps white text on it above 4.5:1 for every accent the guard accepts, so one value serves as fill, line and focus ring. Clay is unchanged. The root layout writes the result in an `html.dark` rule for `--primary`, `--ring`, `--sidebar-primary` and `--sidebar-ring`, after checking it against `HEX` again; the stored accent, `HEX` and `validateAccent()` are untouched. `bg-brand-primary` and `border-brand-primary` read `--primary`, so they follow the church's accent in both modes.

Overriding `accent` produces a *partial* palette by design: only the fill (`--primary`, `--sidebar-primary`), its derived hover, and the focus rings (`--ring`, `--sidebar-ring`) follow the tenant. `--color-brand-primary-light`, `--color-brand-primary-text` (deep clay), `--color-brand-accent` (Marigold), `--color-brand-accent-text`, and `--color-brand-warm` all stay bound to the platform constants rather than inventing a wider color-derivation scheme. Note the resulting name collision — `branding.accent` overrides `NEXT_PUBLIC_COLOR_PRIMARY`, *not* `NEXT_PUBLIC_COLOR_ACCENT`.

Tenant tokens are resolved per request and applied as CSS custom properties; there is no per-tenant CSS bundle. The root layout (`app/layout.tsx`) applies them to the whole app shell, but only for an authenticated request — it resolves the signed-in user's own org via `getRequestBranding()` (`lib/branding.ts`); an anonymous request there renders the platform defaults instead, since the root layout has no legitimate org context of its own (a request host is not a safe basis for anonymous branding — see AGENTS.md's Multi-tenancy section). Outbound email in `lib/email/*` carries the same identity: the org's `display_name` as the From: display name and `reply_to` as Reply-To.

A tenant may not change layout, typography, structural or semantic colors, or the two42 wordmark on platform-level surfaces (sign-in, "powered by").

---

## Page frame

The iPhone app's tabs, header, menus and native patterns are in [IPHONE-APP.md](IPHONE-APP.md).

Every page is built from the same frame, so moving between sibling pages never makes the layout jump.

**The frame** is one sidebar and one account menu, the same for a member, a leader, a church admin and an operator.

- **From `md` up** there is no top bar. The sidebar (`components/layout/Sidebar.tsx`) holds, top to bottom: the wordmark and the collapse control; the page list for where the person is; the account block. Collapsed, the wordmark becomes the 42 mark, the group block becomes its initials circle with the name as its tooltip and for screen readers, the pages become their icons, and the account block becomes the photo or initials.
- **On a phone** a top bar (`components/layout/Header.tsx`) holds the wordmark on the left and one **Menu** button on the right, and stays visible whether the drawer is open or closed. The drawer holds the same page list with the same account block at the bottom.
- **The account block** (`components/layout/AccountBlock.tsx`) shows the person's photo, or their initials, and their name; an operator, who has no profile in any church, is shown by their sign-in address. Its menu lists, in this order: **My profile**, **Settings**, **Church admin** (church admins only), **Platform** (operators only), then **Help**, **Privacy**, **Terms**, then **Sign out**, set apart as the last item, with the running version in small muted text beneath it. A row is listed only when it opens for that person, so a pending person gets Help, Privacy, Terms and Sign out, and an operator outside a church gets Platform and those same rows. The menu opens on click, tap, Enter or Space and closes with Escape. It never opens on hover.
- **Sign out** appears once in the frame, in that menu. Signed in, there is no footer; Settings repeats Help, Privacy and Terms.
- **Church admin, Platform and Group settings pages** use the same frame with their own page list. Church admin is led by the way back to Home, and so is Platform for an operator who belongs to a church; an operator outside a church has no Home, so Platform has no way back. Group settings, for the group's leaders only, is led by the way back to the group, named for it, and lists Details, Requests, Privacy and joining, Invite links, Teams and Labels, with the number of requests to join waiting on Requests. Group settings opens on Details.
- **The wordmark** takes a member to Home (`/dashboard`): the page that lists all of their groups, or for a member of one group, that group's Home. Its link is at least 44px tall in the sidebar, as the 42 mark, and in the phone bar.
- **Signed out**, the header offers **Sign in** at every width, except on the sign-in page itself, and the page ends with the footer, whose copyright line ends with the running version.

Who sees which row is decided on the server, from the signed-in person's own row (`components/layout/account.ts`, built in `app/layout.tsx`).

**Page order** (`lib/groups/nav.ts`). Inside a group the pages are three clusters separated by spacing, with no section labels:

1. Home, Calendar, Announcements
2. Prayer, Lessons, Serving, Supper club (Serving for people on a team, the people who run the group's teams, and everyone while a team takes requests to join or has something to read; Supper club only where the group has turned it on)
3. Directory, Give, About

Then, below a rule, **Group settings** for leaders only, showing the number of requests to join waiting on that group, and no number at zero.

- **One Home at a time.** Inside a group, Home is that group's Home. No list ever shows two items with the same label.
- **The group block** sits above the pages and, expanded, always names the group in text beside its color. For a member of one group it is a label. For a member of two or more it is the group switcher: its first row, **All groups**, opens the page that lists all of their groups, where the list is Home, Calendar and Directory.
- **Find a group** is the last row of the group switcher for a member of two or more groups. For everyone else it is a quiet last row below the group's pages, because their group block does not open. It shows only when the church lets members find groups.

Why this order:

- What's happening comes first, because finding out what's on and when is the main reason people open the app.
- Taking part comes next. Serving and Supper club are last in their cluster, so the list differs only by the rows a person or group has.
- Pages people look things up in come last, most-used first.
- Managing the group sits apart from member pages.
- People scan a new menu from the top and later rely on remembered positions, so the order should not change again without usage counts that justify it. Directory's place is the one to recheck once the pilot has counts.

**Tab titles** come from `pageTitle()` (`lib/pageTitle.ts`) on every page: `{Page} · {Group} · {Church}` inside a group, `{Page} · {Church}` elsewhere signed in, `{Page} · two42` signed out.

![Invite links on the page frame at 1280 wide](page-frame/invites-after-1280.webp)

**`PageContainer`** (`components/layout/PageContainer.tsx`) sets the content width. It has three named widths and one gutter (16px on phone, 24px from `sm`, 32px from `lg`) at every width:

| Width | Max | Use for |
|---|---|---|
| `reading` | `max-w-2xl` | forms and single-column reading |
| `default` | `max-w-4xl` | standard content pages, settings |
| `wide` | `max-w-6xl` | tables, boards, wide grids |

**`PageHeader`** (`components/layout/PageHeader.tsx`) is the page's one heading:

- **Title** — espresso Fraunces, the page's only `h1`.
- **Subtitle** — optional, one line of plain copy.
- **Back link** — optional, above the title, labelled `Back to {parent page name}` ("Back to Lessons", "Back to Calendar"), at a 44px target. A back link always names its parent page; there is no bare "Back".
- **Primary action** — optional, right of the title on desktop and full width below the subtitle on phone.

**Form pages** take their title from `PageHeader`, never from a `CardTitle`, and end with Save + Cancel: the primary Save first, Cancel returning to the back link's page.

![Add event on the page frame at 390 wide](page-frame/add-event-after-390.webp)

**Cards** own their vertical inset: `CardContent` drops its own padding at the card's top and bottom edges, so a card with no header is as deep at the top as at the bottom. For a roomier card, pad the `Card`, not its content.

---

## Page states

Loading, empty and failed must never be mistaken for each other. Each has one look and one wording, from `components/states/`.

**Loading** — `PageLoading` in a route's `loading.tsx` keeps the page frame and the page's own `PageHeader`, and draws a skeleton of the content area (`LoadingState`). A screen reader hears "Loading {thing}" once; the skeleton is hidden from it. When the title depends on the data (Home's greeting), or routes under the segment carry different titles, a title-shaped placeholder holds its place instead of a wrong title.

A `loading.tsx` streams the response, so the HTTP status is sent before the page runs: a `notFound()` below it answers 200, and a `redirect()` happens in the browser. Never put one above a route that guards access with `notFound()` — the group pages (`/g/…`) and `/find-a-group` among them — which is why there is no root `app/loading.tsx`.

![Calendar loading at 1280 wide](page-states/loading-calendar-1280.webp)

**Empty** — `EmptyState` is for a read that succeeded and found nothing: a dashed box, a Clay icon on a warm tile, one line in the page's own terms ("No announcements yet."), and for people who can act, the action ("Add announcement"). This is the one state where warmth is allowed.

![Announcements empty at 390 wide](page-states/empty-390.webp)

**Failed** — `ErrorState` is for a read that failed: a solid card with a red alert icon, "Couldn't load {thing}." and a **Try again** button that re-runs the page's server reads. It is announced as an alert and never reuses the empty-state copy. When the page's server read logged the failure, a quiet `Reference: K7M29QXD` line sits under the button, the same value as the log line (`docs/security/logging.md`), so the person can quote it; a read made in the browser shows none.

![Announcements failed at 1280 wide](page-states/error-1280.webp)

A server page splits a list read three ways with `readList()` (`lib/supabase/readList.ts`): rows, an empty list, or `null` when the read failed. Render `ErrorState` on `null` and `EmptyState` only on an empty list.

**Not found** — `app/not-found.tsx` is the branded 404 for any unknown URL and every `notFound()`: a `PageHeader` reading "Page not found" and a **Go to Home** button.

---

## Messages

**Errors** read "Couldn't {verb} {thing}." followed by what to do: "Couldn't save the fund. Try again." Build them with `failureMessage()` (`lib/errorCopy.ts`), which picks the next step from the response — check the connection, sign in again, wait a minute — and never shows server text: no `error.message` from Postgres, PostgREST or Auth and no API `data.error` reaches a toast or alert. The one exception is the platform operator pages: `operatorMessage()` shows the 400 and 409 sentences that `app/api/platform/**` writes for the operator to act on, and nothing else. When a route uses a status to mean something specific (a 409 that means someone else got there first), pass the whole sentence for it.

**Success toasts** say what happened, in the past tense, with no exclamation marks: "Fund deleted."

**Form fields** that fail validation are marked where they are, never only in a toast: the control gets `aria-invalid`, the message sits right below it and is tied to it with `aria-describedby` (`FieldError` and `invalidFieldProps()` in `components/ui/field-error.tsx`), and submitting moves focus to the first invalid field. Messages say what to enter: "Enter a first name." `ProfileForm` is the reference.

**Required fields** carry a `*` after their label and nothing marks an optional one: no "(optional)". A form with a required field starts with "\* Required" above its first field; a form with none shows no legend. A field is required only when the form refuses to save without it. Use `<Label required>` and `RequiredLegend` from `components/ui/label.tsx` (`RequiredMark` for a caption that isn't a `<Label>`, such as a fieldset legend), never a hand-typed asterisk. The asterisk is hidden from screen readers; the control carries `required` or `aria-required="true"` so it is announced as required instead. It is the destructive red `#B42318`, which holds 4.5:1 on every light ground (above), and it is never the only cue: the legend says what it means. One exception: a host's question on an event's answer card shows "· Required" after its text in place of the `*` and the legend, and only while **Going** is chosen, since **Maybe** and **Can't go** save without it.

**Confirmations** use `ConfirmDialog` (`components/ConfirmDialog.tsx`), never the browser's `confirm()`: the title asks the question and names the thing ("Delete General fund?"), the description is one sentence on what happens next, and the destructive button is named for the action — "Delete fund", never "OK".

---

## Email

Every email, from the app or from an edge function, renders through one layout: `supabase/functions/_shared/email-html.ts`. It lives on the edge side because edge functions cannot import from `lib/`; `lib/email/*` imports it from there.

- **Ground and text:** a card (`#FBF7F0`) on Warm Paper, Espresso text, muted `#5C5044` for small print, deep clay `#8A4227` for links, and `#F3E7D9` behind a panel of facts. All of them hold 4.5:1; `lib/email/layout.test.ts` measures every pair.
- **Accent:** the church's accent fills buttons, with white text, and appears nowhere else. It is never text: an accent only has to hold 4.5:1 against white.
- **Type:** Fraunces headings and Inter body, each with web-safe fallbacks, since most mail clients load neither. Body 18px, small print 16px.
- **Copy:** sentence-case buttons named for the action, dates as dates, no exclamation marks, and a sign-off of the church's name alone.

---

## Accessibility floor

- Body text ≥ 16px; never below 14px for meaningful content.
- Text contrast ≥ 4.5:1 (≥ 3:1 for large text). On light grounds, Clay text is `text-brand-primary-text` and Marigold text is `text-brand-accent-text`, headings included; Clay and Marigold themselves are fills, and the large-text allowance is not used for brand colors.
- Touch targets ≥ 44×44px, and ≥ 48×48dp in the Android app, with generous spacing.
  - A link inside a sentence is exempt, as the Web Content Accessibility Guidelines allow for a target in a sentence or block of text: making it 44px tall would break the line. In "To change your email, go to Settings." the link stays at the height of its line. Every other target keeps the floor, a link that stands on its own line among them, such as the back link in `PageHeader`.
- Controls are as tall as a text box (48px) and as wide as their words. A button, segmented choice or drop-down is never taller than the field beside it. A secondary choice uses a small drop-down, not a row of large buttons.
- A placeholder never shows an example value, such as `(555) 123-4567`: it reads as an answer already filled in. Put an example in the help text, and only when the label alone is ambiguous.
- New screens use the app's own components and the tokens above, with no one-off styles. A pull request that changes what a person sees carries screenshots at 390px and 1280px wide, and on iPhone with large text for the phone app.
- Never encode meaning in color alone; pair it with a label or icon.
- Assignment/roster UIs show current members by default with an explicit "add" mode — never full toggle lists.
