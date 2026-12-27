import { googleProblems } from './google'

// Every message the sign-in page can show. The address selects one, so a message missing here does not appear.
export const loginErrors = {
  notConfigured: 'Sign-in is not configured yet.',
  // These three match what text() reports for the fields on this page.
  emailLength: 'Email must be between 1 and 254 characters.',
  inviteLength: 'invite code must be between 1 and 100 characters.',
  codeLength: 'verification code must be between 6 and 10 characters.',
  emailInvalid: 'Enter a valid email address.',
  inviteInvalid: 'That invite code is invalid. Check it and try again.',
  sendFailed: 'We couldn’t send a verification code. Please try again shortly.',
  emailMissing: 'Enter your email address again.',
  resendTooSoon: 'Please wait 60 seconds before requesting another code.',
  codeMissing: 'Enter the code from your email, or request a new one.',
  codeInvalid: 'That code is invalid or expired. Check it or request a new one.',
} as const

// Shown after signing out when Supabase did not confirm it. The sign-in page leaves it out while this browser has a session.
export const signedOutHere = 'You’re signed out in this browser. We couldn’t confirm the sign-out for your other devices, so they may still be signed in. To sign them out, select “Sign out” on each one, or sign in here again later and then sign out.'

export const loginDone = { resent: 'A new verification code has been requested.' } as const

export function loginNotice(query: Record<string, unknown>) {
  return {
    error: [...Object.values(loginErrors), signedOutHere, ...Object.values(googleProblems)].find((message) => message === query.error),
    done: Object.values(loginDone).find((message) => message === query.done),
  }
}
