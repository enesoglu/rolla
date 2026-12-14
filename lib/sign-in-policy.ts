/**
 * Who may sign in: any Google account with an e-mail address. The old
 * closed-pilot invite list (AUTH_ALLOWED_EMAILS) is gone; whether guests may
 * play without signing in is the site mode's job (lib/site-mode.ts).
 */
export function canSignIn(user: { email?: string | null }): boolean {
  return Boolean(user.email);
}
