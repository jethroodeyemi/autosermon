import { tr } from './i18n'

/** What the account server says in English, in the app's language; anything else is shown as it came. */
const TEXTS: Record<string, string> = {
  get 'You are signed out. Sign in again.'() { return tr('You are signed out. Sign in again.') },
  get 'This device is signed out.'() { return tr('This device is signed out.') },
  get 'This device was signed out from the workspace.'() { return tr('This device was signed out from the workspace.') },
  get 'This device is no longer in your workspace.'() { return tr('This device is no longer in your workspace.') },
  get 'That account is no longer available.'() { return tr('That account is no longer available.') },
  get 'No billing history yet. Choose a paid plan first.'() { return tr('No billing history yet. Choose a paid plan first.') },
  get 'Sign-in is unavailable right now. Try again later.'() { return tr('Sign-in is unavailable right now. Try again later.') },
  get 'Could not read your account. Try again shortly.'() { return tr('Could not read your account. Try again shortly.') },
  get 'That account has no email address. Sign in with another account.'() { return tr('That account has no email address. Sign in with another account.') },
  get 'That sign-in request is no longer valid. Start again from the app.'() { return tr('That sign-in request is no longer valid. Start again from the app.') },
  get 'The sign-in code expired. Start again from the app.'() { return tr('The sign-in code expired. Start again from the app.') },
  get 'That sign-in was declined.'() { return tr('That sign-in was declined.') },
  get 'That code has already been used. Start again from the app.'() { return tr('That code has already been used. Start again from the app.') },
  get 'Too many checkouts from this computer; try again in a minute.'() { return tr('Too many checkouts from this computer; try again in a minute.') },
  get 'Too many downloads from this computer; try again in a minute.'() { return tr('Too many downloads from this computer; try again in a minute.') },
  get 'AutoSermon Cloud transcription is unavailable right now. Try again later.'() { return tr('AutoSermon Cloud transcription is unavailable right now. Try again later.') },
  get 'Your plan’s cloud transcription allowance is used up.'() { return tr('Your plan’s cloud transcription allowance is used up.') },
  get 'Sign in again to use AutoSermon Cloud.'() { return tr('Sign in again to use AutoSermon Cloud.') },
  get 'Your subscription is inactive. Update your billing details.'() { return tr('Your subscription is inactive. Update your billing details.') },
  get 'AutoSermon Cloud AI is unavailable right now; try again later or add an AI provider key.'() { return tr('AutoSermon Cloud AI is unavailable right now; try again later or add an AI provider key.') },
  get 'That request is too large for AutoSermon Cloud; use an image under 4 MB.'() { return tr('That request is too large for AutoSermon Cloud; use an image under 4 MB.') },
  get 'AutoSermon Cloud could not get an answer; try again in a moment.'() { return tr('AutoSermon Cloud could not get an answer; try again in a moment.') },
  get 'AutoSermon Cloud is busy; try again in a moment.'() { return tr('AutoSermon Cloud is busy; try again in a moment.') },
  get 'AutoSermon Cloud took too long to answer; try again.'() { return tr('AutoSermon Cloud took too long to answer; try again.') },
  get 'Too many AI requests from this computer; try again in a minute.'() { return tr('Too many AI requests from this computer; try again in a minute.') },
  get 'That translation is not in the store.'() { return tr('That translation is not in the store.') },
  get 'That translation is not available yet.'() { return tr('That translation is not available yet.') },
  get 'Your church already owns that translation.'() { return tr('Your church already owns that translation.') },
  get 'Your church has not bought that translation.'() { return tr('Your church has not bought that translation.') },
  get 'That translation cannot be downloaded right now; try again later.'() { return tr('That translation cannot be downloaded right now; try again later.') }
}

export const serverText = (message: string): string => TEXTS[message] ?? message
