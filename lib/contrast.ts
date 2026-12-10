/**
 * Pure WCAG contrast math and the branding.accent write-path guard.
 * Client-safe on purpose: lib/branding.ts (which re-exports
 * this module's API) imports @/lib/supabase/server and so can never reach a
 * "use client" component — the /platform branding form imports its live
 * contrast readout from here instead. Keep this module free of server
 * imports.
 */

// accent is interpolated into every CSS context this app emits — the <style>
// block in app/layout.tsx and the inline style="" attributes throughout
// lib/email/* — with no per-sink escaping. This strict hex shape is the
// CSS-injection guard for all of them. Do not relax it.
export const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * WCAG 4.5:1 is enforced on the WRITE path only. accent is rendered as
 * a button BACKGROUND carrying the hardcoded --primary-foreground: #FFFFFF
 * (app/globals.css), so white is the reference — and by symmetry the
 * same ratio covers accent-as-link-text on white. It is deliberately NOT
 * measured against Warm Paper (#F4EEE2): the platform's own Clay default
 * scores 3.93:1 there, which is why DESIGN.md reserves deep clay (#8A4227,
 * `text-brand-primary-text`) for body text on light grounds. Do not "fix"
 * this by changing the reference.
 *
 * Scope: the SOLID fill. The hover fill is `--primary-hover` in
 * app/globals.css, a color-mix of the accent toward black, which only ever
 * darkens, so an accent that passes here yields a hover that passes too;
 * there is nothing further to validate.
 */
export const ACCENT_CONTRAST_REFERENCE = "#FFFFFF";
export const ACCENT_CONTRAST_MIN = 4.5;

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG relative luminance of a validated 6-digit hex color. */
export function relativeLuminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (
    0.2126 * channelLuminance((n >> 16) & 0xff) +
    0.7152 * channelLuminance((n >> 8) & 0xff) +
    0.0722 * channelLuminance(n & 0xff)
  );
}

/** WCAG contrast ratio between two validated 6-digit hex colors. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export type AccentValidation =
  | { ok: true; accent: string; ratio: number }
  | { ok: false; reason: string };

/**
 * Write-path guard for branding.accent. Rejects anything HEX rejects (the
 * CSS-injection boundary) and anything below ACCENT_CONTRAST_MIN. Clay
 * #B85C38 passes at 4.539:1 with only 0.039 of headroom, so the exact sRGB
 * linearization above is load-bearing — never round the ratio before
 * comparing.
 */
export function validateAccent(raw: unknown): AccentValidation {
  if (typeof raw !== "string" || !HEX.test(raw)) {
    return { ok: false, reason: "Accent must be a 6-digit hex color such as #B85C38." };
  }
  const ratio = contrastRatio(raw, ACCENT_CONTRAST_REFERENCE);
  if (ratio < ACCENT_CONTRAST_MIN) {
    return {
      ok: false,
      reason: `Accent ${raw} has ${ratio.toFixed(2)}:1 contrast against white text; 4.5:1 is required.`,
    };
  }
  return { ok: true, accent: raw, ratio };
}

/**
 * The lightest ground the dark palette draws the accent on (`--muted` /
 * `--brand-warm` in app/globals.css's html.dark block), and the floor a fill
 * or line must hold against it to be seen.
 */
export const DARK_ACCENT_GROUND = "#2E251D";
export const DARK_ACCENT_MIN = 3;

/**
 * The accent as dark mode draws it: unchanged when it already stands out from
 * the dark grounds, otherwise mixed toward white only as far as
 * DARK_ACCENT_MIN needs. Stopping there keeps white text on it above 4.5:1
 * for every accent the write-path guard accepts (3:1 on the ground is about
 * 5:1 against white). Takes an accent that already matches HEX and returns
 * `#RRGGBB`; anything else is returned untouched for the caller to reject.
 */
export function accentOnDark(accent: string): string {
  if (!HEX.test(accent)) return accent;
  const n = parseInt(accent.slice(1), 16);
  for (let step = 0; step <= 255; step++) {
    const channel = (shift: number) => {
      const c = (n >> shift) & 0xff;
      return Math.round(c + ((255 - c) * step) / 255)
        .toString(16)
        .padStart(2, "0");
    };
    const mixed = step === 0 ? accent : `#${channel(16)}${channel(8)}${channel(0)}`.toUpperCase();
    if (contrastRatio(mixed, DARK_ACCENT_GROUND) >= DARK_ACCENT_MIN) return mixed;
  }
  return "#FFFFFF";
}
