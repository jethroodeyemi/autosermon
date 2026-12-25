import { tr } from './i18n'

/** What the account server says in English, in the app's language; anything else is shown as it came. */
const TEXTS: Record<string, string> = {
  'You are signed out. Sign in again.': tr('You are signed out. Sign in again.'),
  'This device is signed out.': tr('This device is signed out.'),
  'This device was signed out from the workspace.': tr('This device was signed out from the workspace.'),
  'This device is no longer in your workspace.': tr('This device is no longer in your workspace.'),
  'That account is no longer available.': tr('That account is no longer available.'),
  'No billing history yet. Choose a paid plan first.': tr('No billing history yet. Choose a paid plan first.'),
  'Sign-in is unavailable right now. Try again later.': tr('Sign-in is unavailable right now. Try again later.'),
  'Could not read your account. Try again shortly.': tr('Could not read your account. Try again shortly.'),
  'That account has no email address. Sign in with another account.': tr('That account has no email address. Sign in with another account.'),
  'That sign-in request is no longer valid. Start again from the app.': tr('That sign-in request is no longer valid. Start again from the app.'),
  'The sign-in code expired. Start again from the app.': tr('The sign-in code expired. Start again from the app.'),
  'That sign-in was declined.': tr('That sign-in was declined.'),
  'That code has already been used. Start again from the app.': tr('That code has already been used. Start again from the app.'),
  'Too many checkouts from this computer; try again in a minute.': tr('Too many checkouts from this computer; try again in a minute.'),
  'Too many downloads from this computer; try again in a minute.': tr('Too many downloads from this computer; try again in a minute.'),
  'AutoSermon Cloud transcription is unavailable right now. Try again later.': tr('AutoSermon Cloud transcription is unavailable right now. Try again later.'),
  'Your plan’s cloud transcription allowance is used up.': tr('Your plan’s cloud transcription allowance is used up.'),
  'Sign in again to use AutoSermon Cloud.': tr('Sign in again to use AutoSermon Cloud.'),
  'Your subscription is inactive. Update your billing details.': tr('Your subscription is inactive. Update your billing details.'),
  'AutoSermon Cloud AI is unavailable right now; try again later or add an AI provider key.': tr('AutoSermon Cloud AI is unavailable right now; try again later or add an AI provider key.'),
  'That request is too large for AutoSermon Cloud; use an image under 4 MB.': tr('That request is too large for AutoSermon Cloud; use an image under 4 MB.'),
  'AutoSermon Cloud could not get an answer; try again in a moment.': tr('AutoSermon Cloud could not get an answer; try again in a moment.'),
  'AutoSermon Cloud is busy; try again in a moment.': tr('AutoSermon Cloud is busy; try again in a moment.'),
  'AutoSermon Cloud took too long to answer; try again.': tr('AutoSermon Cloud took too long to answer; try again.'),
  'Too many AI requests from this computer; try again in a minute.': tr('Too many AI requests from this computer; try again in a minute.'),
  'That translation is not in the store.': tr('That translation is not in the store.'),
  'That translation is not available yet.': tr('That translation is not available yet.'),
  'Your church already owns that translation.': tr('Your church already owns that translation.'),
  'Your church has not bought that translation.': tr('Your church has not bought that translation.'),
  'That translation cannot be downloaded right now; try again later.': tr('That translation cannot be downloaded right now; try again later.')
}

export const serverText = (message: string): string => TEXTS[message] ?? message
