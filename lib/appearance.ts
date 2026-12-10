/**
 * The Appearance choice (Settings → Display), kept on the device. Client-safe
 * and free of React, so the root layout, the settings card and tests share it.
 */

export const APPEARANCES = ["system", "light", "dark"] as const;
export type Appearance = (typeof APPEARANCES)[number];
export type Scheme = "light" | "dark";

/** localStorage key. Absent means System, so a new device follows its own setting. */
export const APPEARANCE_KEY = "pref-appearance";
export const DARK_QUERY = "(prefers-color-scheme: dark)";

export const APPEARANCE_OPTIONS: { value: Appearance; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** Anything but a stored Light or Dark is System. */
export function parseAppearance(raw: unknown): Appearance {
  return raw === "light" || raw === "dark" ? raw : "system";
}

export function resolveScheme(choice: Appearance, deviceDark: boolean): Scheme {
  if (choice === "system") return deviceDark ? "dark" : "light";
  return choice;
}

/**
 * Runs in <head> before the body paints, so a page never shows in the other
 * mode or text size first. Storage is read inside its own try: when a browser
 * blocks it, the device's setting still applies. Keep it in step with
 * parseAppearance and resolveScheme; lib/appearance.test.ts runs it against both.
 */
export const DISPLAY_PREFS_SCRIPT =
  `(function(){var d=document.documentElement,t=null,a=null;` +
  `try{t=localStorage.getItem("pref-textsize");a=localStorage.getItem("${APPEARANCE_KEY}")}catch(e){}` +
  `if(t==="large"||t==="larger")d.dataset.textsize=t;` +
  `var k=a==="dark"||(a!=="light"&&!!window.matchMedia&&window.matchMedia("${DARK_QUERY}").matches);` +
  `d.classList.toggle("dark",k)})()`;
