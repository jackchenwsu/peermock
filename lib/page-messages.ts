import type { loginDone, loginErrors } from './login-messages'

// The page adds a link for help after this message. The link is never part of the address.
export const profileTaken = 'That profile cannot be linked.'

export const newerFeedback = 'This was not saved. You already have different feedback saved for this session. Press “Save feedback” again to replace it, or use the saved version.'

export const outdatedAdmin = 'That page was out of date, so nothing was changed. Check what this page shows now before you try again.'

// Every message the community, admin and session pages can show. The address selects one.
// InputError, text() and flash() only accept messages listed here or in login-messages, so typecheck finds a missing one.
const errors = [
  'community name must be between 2 and 30 characters.',
  'LinkedIn profile must be between 1 and 500 characters.',
  'company must be between 1 and 120 characters.',
  'job title must be between 1 and 120 characters.',
  'practice topic must be between 0 and 240 characters.',
  'meeting link must be between 1 and 1200 characters.',
  'notes must be between 0 and 600 characters.',
  'notes must be between 4 and 600 characters.',
  'feedback must be between 0 and 1200 characters.',
  'report reason must be between 4 and 600 characters.',
  'Enter a valid LinkedIn profile URL, such as https://www.linkedin.com/in/your-name.',
  'Enter a valid HTTPS meeting link.',
  'Choose an interview type.',
  'Choose a valid local date and time.',
  'Choose a future time.',
  'Choose a session outcome.',
  'Record not found.',
  'Invalid action.',
  'You don’t have permission to perform this action.',
  'You’re signed out. Sign in again in another tab, then save here.',
  'You’re signed out. Sign in again in another tab, then submit here.',
  'This page is out of date, so nothing was saved. Copy what you wrote, reload the page and enter it again.',
  'That page was out of date, so nothing was saved. Make your changes again on this page.',
  'This member account is suspended.',
  'That invite code is invalid or has been rotated. Enter the current code.',
  'You already have an application under review.',
  profileTaken,
  'This application has already been handled or the account is suspended.',
  'You already have a session or booking at this time.',
  'This session is no longer available.',
  'You can’t book your own session.',
  'This session has started, was canceled, or doesn’t belong to you.',
  'This session changed since you opened the page. Check the details and confirm again.',
  'This booking is no longer available.',
  'You can leave feedback after the session ends.',
  newerFeedback,
  'This report was not saved again. We already have one from you with exactly this text. If you have something new to add, change the text first.',
  'This report was not saved. We already have an earlier report from you for this session, so we can’t add another right now.',
  'This account cannot be suspended.',
  outdatedAdmin,
] as const

const done = [
  'Profile saved.',
  'Session published.',
  'Session booked.',
  'Canceled.',
  'Feedback saved.',
  'Report submitted.',
  'Application updated.',
  'Report updated.',
  'Account suspended.',
  'Access restored.',
  'Invite code rotated.',
] as const

export type Messages = {
  error: (typeof errors)[number] | (typeof loginErrors)[keyof typeof loginErrors]
  done: (typeof done)[number] | (typeof loginDone)[keyof typeof loginDone]
}

export function pageNotice(query: Record<string, unknown>) {
  return {
    error: errors.find((message) => message === query.error),
    done: done.find((message) => message === query.done),
  }
}
