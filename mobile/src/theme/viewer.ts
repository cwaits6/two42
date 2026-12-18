/**
 * The full-screen photo viewer's colors. A photo is shown on black in Light and
 * in Dark, so these are fixed values and not palette tokens.
 */
export const viewer = {
  backdrop: "#000000",
  // Light on the backdrop and dark on a pale photo, so the button shows over both.
  control: "rgba(84,84,88,0.65)",
  onBackdrop: "#FFFFFF",
} as const;
