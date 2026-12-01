/** Where the emailed reset link lands: the callback signs the person in, then opens the update password page. */
export function passwordResetRedirect(origin: string): string {
  return `${origin}/api/auth/callback?next=/update-password`;
}
