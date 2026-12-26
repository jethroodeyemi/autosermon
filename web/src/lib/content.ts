import { CONTACT_EMAIL } from './contact'
import { BIBLE } from './docs/bible'
import { GETTING_STARTED } from './docs/getting-started'
import { OUTPUTS } from './docs/outputs'
import { RUNNING } from './docs/running'
import { SERVICE } from './docs/service'
import { STREAM } from './docs/stream'
import { TRANSCRIPTION } from './docs/transcription'
/**
 * Marketing copy, lifted from the design canvas.
 *
 * Kept as data rather than inlined in each page so the feature grid, the FAQ
 * and the docs sidebar all read from one place. The plans themselves are not
 * here: their names, prices, limits and bullets live in the PlanTier table,
 * which the gateway enforces, and prose here points to the pricing page
 * rather than repeating its figures.
 */

export interface Step {
  n: string
  title: string
  body: string
}

export const STEPS: Step[] = [
  {
    n: '01',
    title: 'Plug in the mic',
    body: 'Use any microphone or audio interface. AutoSermon transcribes the service on the computer, and works offline once set up.'
  },
  {
    n: '02',
    title: 'Load the order of service',
    body: 'Build it on the Schedule screen, or import a run sheet and song sheets from PDF, Word, text or CSV. Press Auto and AutoSermon moves through each session on its printed time, holds a song while the room is still singing, and follows it line by line.'
  },
  {
    n: '03',
    title: 'Preach',
    body: 'A reference said aloud, or a passage quoted without one, is caught as it is spoken. With Auto live on, the verse goes straight to the screens. With it off, it waits for one click.'
  }
]

export interface Feature {
  tag: string
  title: string
  body: string
}

/* Twelve cells: the home grid is three across. */
export const FEATURES: Feature[] = [
  {
    tag: 'SCRIPTURE',
    title: 'Verses as they are read',
    body: '"John 3:16", "chapter three verse sixteen" and "turn to Judges four" are caught as they are said. A passage quoted without a reference is matched to its verse, on the computer.'
  },
  {
    tag: 'REQUESTS',
    title: 'Requests from the room',
    body: '"Media, can you give us Zechariah 4:7", "next slide please" and "leave it up" are suggested on the desk as they are said, or carried out with undo.'
  },
  {
    tag: 'BIBLE',
    title: 'Translations and search',
    body: 'KJV is built in. ASV, YLT, Darby, Geneva 1599 and others install free, or import your own. Search by reference or by words, browse a chapter, and compare translations side by side.'
  },
  {
    tag: 'SONGS',
    title: 'Songs, line by line',
    body: 'While Auto runs the service, what the room sings is matched to the songs on the playlist, and the right line goes up. The slide comes down after the singing stops.'
  },
  {
    tag: 'SERVICE',
    title: 'Order of service',
    body: 'Timed items: songs, prayer, sermon, offering, communion and more. Auto moves through them on the printed times and on what it hears, and turns sermon slides as they are preached.'
  },
  {
    tag: 'SLIDES',
    title: 'Slides and lyrics',
    body: 'Text, timer, image, video, icon, shape and HTML layers, with transitions and slide actions. Import PowerPoint, ProPresenter libraries as they were designed, and songs from OpenSong and OpenLP.'
  },
  {
    tag: 'OUTPUT',
    title: 'Every screen',
    body: 'One output per monitor, plus movable windows. A look switches the layers and themes of every audience screen at once. Lower thirds, scrolling tickers and notices go over the slides.'
  },
  {
    tag: 'STAGE',
    title: 'Stage screens',
    body: 'Current and next slide, notes, clock, timer and a stage message for the platform, in layouts you design.'
  },
  {
    tag: 'LIVE',
    title: 'Switch, record and stream',
    body: 'Cut between cameras, slides and videos on a switcher that works like an ATEM, then record the service and stream it to YouTube. Or connect a Blackmagic ATEM and work it from the same page.'
  },
  {
    tag: 'HISTORY',
    title: 'Transcript history',
    body: 'Every transcript is kept with its verses and notes. Read it back after the service, or export it as text or subtitles.'
  },
  {
    tag: 'CONTROL',
    title: 'Hotkeys, MIDI and a phone',
    body: 'Every action has a hotkey you can change. A MIDI controller can drive slides, clears, the timer and transcription. A phone on the network works as a remote, and other apps can use the HTTP API.'
  },
  {
    tag: 'AI',
    title: 'AI on your plan or your own key',
    body: 'An assistant that can run the whole app, sermon notes, search by meaning and text to slides. Use your plan’s AI credits, or your own OpenAI, Anthropic, Gemini or Groq key, or a local Ollama model.'
  }
]

export interface FeatureRow {
  tag: string
  title: string
  body: string
  points: string[]
  shot: string
  /** Real screenshot in web/public/shots, captured by scripts/shoot-site.mjs. */
  image: string
}

export const FEATURE_ROWS: FeatureRow[] = [
  {
    tag: 'SCRIPTURE',
    title: 'Verses from what is said',
    body: 'AutoSermon transcribes the service and finds the scripture in it. A reference said aloud is caught as soon as it is complete. A passage quoted without one is matched to its verse, on the computer, with no AI key.',
    points: [
      'Auto live: references go up by themselves, quoted passages once the match reaches the level you set',
      'Nothing goes up while the room is singing',
      'With Auto live off, each verse waits for Go live or Add as slide',
      'Requests to the desk, like "Media, can you give us Zechariah 4:7", are suggested, or carried out with undo',
      'A translation the preacher names, if it is installed, becomes the one in use',
      'Transcription on the computer, offline, or with your own OpenAI, Groq or Gemini key'
    ],
    shot: 'Live transcript with detected verses',
    image: '/shots/detection.png'
  },
  {
    tag: 'SERVICE',
    title: 'The order of service, run for you',
    body: 'A schedule of timed sessions: songs, prayer, sermon, offering, communion and more. Press Auto and AutoSermon moves through it on the printed times and on what it hears.',
    points: [
      'Singing is held while the room keeps singing',
      'Songs followed line by line, from the presentation or playlist linked to each session',
      'Sermon slides turn as they are preached',
      'As many timers as you need: countdowns, countdowns to a time, and elapsed time. A schedule runs on the one you choose',
      'Import a run sheet and song sheets from PDF, Word, text or CSV',
      'Read an order of service from a photo, with AI'
    ],
    shot: 'Schedule screen with the order of service',
    image: '/shots/timer.png'
  },
  {
    tag: 'SLIDES',
    title: 'A slide editor with layers',
    body: 'Build slides from text, timer, image, video, icon, shape and HTML layers. Put what the preacher will say in a slide’s notes, and AutoSermon turns to it when it is said.',
    points: [
      'Layers panel, text styles and an HTML inspector',
      'Slide transitions and layer entrances',
      'Slide actions: clear a layer, start a timer, show a prop or message, or switch a look or stage layout as the slide goes live',
      'Slides in any size: 1920×1080, 4K, portrait or your own',
      'ProPresenter presentations as they were designed, with their pictures, text and shapes as layers',
      'PowerPoint files as pictures of the slides, as editable slides, or as text alone',
      'Paste lyrics or notes and they are split into slides',
      'Export slides as PNG images, in 4K on Pro'
    ],
    shot: 'Slide editor with layers panel',
    image: '/shots/editor.png'
  },
  {
    tag: 'LOOKS',
    title: 'Looks and themes',
    body: 'A look saves what every audience screen shows: its layers, and its themes for slides, scripture and AI notes. Switch them all at once from a slide, the Output menu or the Program preview.',
    points: [
      'Lower third and full-screen scripture themes',
      'Choose the text boxes for the verse and its reference',
      'Themes filed in categories you name',
      'Solid, gradient, image or video backgrounds',
      'Themes for props, messages and stage screens'
    ],
    shot: 'Theme editor',
    image: '/shots/theme-editor.png'
  },
  {
    tag: 'OUTPUTS',
    title: 'Every screen',
    body: 'AutoSermon drives every monitor the computer has, plus movable windows. A screen keeps its setup while its monitor is unplugged, and takes it up again when it is back.',
    points: [
      'Stage screens: current and next slide, notes, clock, timer and a stage message',
      'Props and messages over the slides: lower thirds, scrolling tickers, and notices with blanks to fill in, like a child’s name',
      'Each screen on or off by itself, and one switch for all the audience screens',
      'Web output: the audience screen in any browser on your network, and in OBS or vMix as a browser source (Standard)',
      'ProPresenter output: what is on screen, in text files ProPresenter can show (Standard)',
      'A phone remote, a media upload page, an HTTP API and network sync between computers'
    ],
    shot: 'Outputs settings with looks and screens',
    image: '/shots/settings-outputs.png'
  },
  {
    tag: 'LIVE',
    title: 'Record and stream the service',
    body: 'One page works like an ATEM switcher: up to eight cameras, the slides and two media players, with preview and program. Record the result, stream it to YouTube or any RTMP server, or do both.',
    points: [
      'Mix, dip, wipe, DVE and sting transitions, a fader bar and fade to black',
      'Two keys and two downstream keys, for lyrics over the cameras, green screen and picture in picture',
      'A super source with four boxes, a sound mixer, camera controls and a multiview on any screen',
      'Automatic switching by rules: to the slides when the pulpit is empty, to a camera where something is happening, or when a verse, a song or a slide goes up',
      'The same page with a Blackmagic ATEM: its multiview, keys, macros, audio, recording and streaming'
    ],
    shot: 'Live page with preview, program, sources and the switcher panel',
    image: '/shots/live.png'
  },
  {
    tag: 'AI',
    title: 'AI on your plan or your own key',
    body: 'Every plan, Free included, comes with AI credits: sign in and the AI features work with no key. Or connect your own OpenAI, Anthropic, Gemini or Groq key, or a local Ollama model, and use no credits.',
    points: [
      'An assistant that can do anything you can do in the app, and asks before it removes or changes anything',
      'AI notes: points, quotes and applications from the sermon as it is preached',
      'Bible search by meaning',
      'AI slide builder: text into slides',
      'Recap slides from the sermon’s points and verses (Pro, on AutoSermon Cloud)',
      'An order of service read from a photo of the run sheet'
    ],
    shot: 'AI settings with provider dropdown',
    image: '/shots/ai-providers.png'
  }
]

export const FAQ: Array<[string, string]> = [
  [
    'Does it need the internet?',
    'Not during a service, unless you stream or use a cloud transcription or AI service. Transcription, verse detection, songs, slides and every screen run on the computer. Setup, Bible downloads and updates need a connection.'
  ],
  [
    'Does it need an account?',
    'No. You need one only for a paid plan or AI credits. Sign in from Settings → Account.'
  ],
  [
    'Does a verse go on screen by itself?',
    'Only with Auto live on. Then a reference said aloud goes up straight away, and a quoted passage once its match reaches 85%, which you can change. Nothing goes up while the room is singing, and the verse clears after 120 seconds unless something replaces it. With Auto live off, verses wait in the Detected panel until you click Go live.'
  ],
  [
    'Which Bible translations are included?',
    'KJV is built in. ASV, AKJV, YLT, Darby, Webster’s, BBE, Geneva 1599 and JPS 1917 are free to install, with free Bibles in 15 other languages, and you can import your own from USFM, OSIS, CSV, JSON or text files.'
  ],
  [
    'Does it work with ProPresenter?',
    'Yes. Any plan can import a ProPresenter library: presentations as they were designed, songs, playlists and media. On Standard and Pro, ProPresenter output puts what is on screen in text files ProPresenter can show.'
  ],
  [
    'Can it stream the service?',
    'Yes, on every plan. The Live page sends cameras plugged into the computer to YouTube or any RTMP server, with the lyrics and scripture over them. It can also control a Blackmagic ATEM switcher, and switch cameras by rules you set.'
  ],
  [
    'Can OBS or vMix show AutoSermon?',
    'Yes, with web output on Standard and Pro. It shows a screen as a web page on your network, which OBS or vMix add as a browser source.'
  ],
  [
    'Which AI features does it have?',
    'The assistant, which can do anything you can do in the app, plus Bible search by meaning, AI notes, the AI slide builder, reading an order of service from a photo, and camera switching with an AI model. They work on every plan, Free included: sign in to use your plan’s AI credits, or add your own OpenAI, Anthropic, Gemini or Groq key, or a local Ollama model, in Settings → AI providers. Your own key uses no credits.'
  ],
  [
    'What are AI credits?',
    'They pay for AutoSermon Cloud, the AI the app uses when you are signed in with no key of your own. Every plan includes some each week or month; the pricing page lists how many. A credit is 1,000 tokens sent or 250 received, and most requests cost a few.'
  ],
  [
    'How many computers can use it?',
    'Any number, without an account. Signed in, each plan covers a set number of computers, listed on the pricing page; sign one out from the workspace to make room. For more, ask about Scale.'
  ],
  [
    'What if a plan lapses during a service?',
    'Nothing on screen changes. The account drops to Free, and whatever is running carries on.'
  ],
  [
    'Which computers does it run on?',
    'Windows 10 or later (64-bit), macOS 13 or later on Apple silicon or Intel, and 64-bit Linux such as Ubuntu 22.04 or later. 6 GB of memory and 4 processor cores are recommended.'
  ],
  [
    'Can it record the service?',
    'Yes, on every plan. The Live page records the program with its sound to a video file, and the sound to a file of its own if you want one. It can record and stream at the same time. Transcripts are kept and export as text or subtitles.'
  ]
]

export const APP_VERSION = '1.0.19'

export interface Download {
  os: string
  meta: string
  req: string
  cta: string
  /** What the system says the first time the app opens, and the way past it. */
  firstOpen?: string
  /** The same app from the platform's own store, which installs without that warning. */
  store?: string
}

export const DOWNLOADS: Download[] = [
  {
    os: 'macOS',
    meta: `v${APP_VERSION} · .dmg`,
    req: 'macOS 13 Ventura or later, Apple silicon or Intel',
    cta: 'Download for Mac'
  },
  {
    os: 'Windows',
    meta: `v${APP_VERSION} · .exe`,
    req: 'Windows 10 (64-bit) or later',
    cta: 'Download for Windows',
    firstOpen: 'If Windows says it protected your PC, choose More info, then Run anyway',
    store: 'https://apps.microsoft.com/detail/9n3g4n7j0hbm'
  },
  {
    os: 'Linux',
    meta: `v${APP_VERSION} · .AppImage`,
    req: 'Ubuntu 22.04 or later, or another 64-bit distribution',
    cta: 'Download AppImage',
    firstOpen: 'First run sudo apt install libfuse2t64 (libfuse2 on 22.04), then allow the file to run as a program'
  }
]

export interface DocSection {
  h: string
  /** A paragraph. */
  p?: string
  /** Numbered steps, in order. */
  steps?: string[]
  /** A bulleted list. */
  list?: string[]
  /** A short tip or caution, set apart. */
  note?: string
  code?: string
}

export interface Doc {
  id: string
  title: string
  crumb: string
  lede: string
  sections: DocSection[]
}

export interface DocGroup {
  name: string
  items: Doc[]
}

/** The documentation, one file per group in lib/docs, in sidebar order. */
export const DOC_GROUPS: DocGroup[] = [GETTING_STARTED, TRANSCRIPTION, BIBLE, SERVICE, OUTPUTS, STREAM, RUNNING]

export const ALL_DOCS: Doc[] = DOC_GROUPS.flatMap((g) => g.items)

export interface Release {
  v: string
  date: string
  title: string
  items: Array<{ kind: 'NEW' | 'FIX' | 'CHANGE'; text: string }>
}

/*
 * Real releases only, newest first. A changelog is a public record of what a
 * church received; it once held four invented ones, and must never again.
 */
export const RELEASES: Release[] = [
  {
    v: '1.0.19',
    date: 'December 25, 2026',
    title: 'AutoSermon in 17 languages',
    items: [
      { kind: 'NEW', text: 'The app is in English, Spanish, Portuguese, French, German, Italian, Dutch, Polish, Romanian, Russian, Korean, Chinese, Japanese, Vietnamese, Indonesian, Filipino and Swahili. It opens in the computer’s language. To change it, use Settings → General → Language.' },
      { kind: 'NEW', text: 'Bible references, quoted verses, “next verse”, songs and presentations are followed in the language of the sermon. A new installation starts with the computer’s language and a free Bible in it. To change it, use Settings → Transcription.' },
      { kind: 'NEW', text: 'NVIDIA Nemotron 3.5 + Parakeet, a speech model for 13 languages besides English.' },
      { kind: 'NEW', text: 'Free Bibles in 15 more languages in the translations window, such as Reina-Valera (1909), Louis Segond (1910), Luther (1912) and the Synodal translation.' },
      { kind: 'NEW', text: 'Bible books have their names in the Bible’s language on every screen, such as Juan 3:16. References can be typed in that language or in English.' },
      { kind: 'CHANGE', text: 'A Bible keeps its own verse numbers where they differ from the King James Version.' },
      { kind: 'FIX', text: 'Free translations installed from the translations window had no Revelation. Installed copies are repaired the next time AutoSermon opens with an internet connection.' }
    ]
  },
  {
    v: '1.0.18',
    date: 'December 25, 2026',
    title: 'One page to record and stream, and slides in any size',
    items: [
      { kind: 'NEW', text: 'Live, one page in place of Recorder and Stream, works like an ATEM switcher: a multiview, Program and Preview, and a panel of keys. Record and stream from it, with this computer or an ATEM.' },
      { kind: 'NEW', text: 'On the Live page: Mix, Dip, Wipe, DVE and Sting transitions, a fader bar, Fade to black, picture in picture, two keys and two downstream keys, a super source, two media players and two colors.' },
      { kind: 'NEW', text: 'A sound mixer on the Live page: On, AFV or Off for each input, with a level and a delay, and headphones. The Camera palette sets a camera’s gain, black level, zoom, focus and shutter.' },
      { kind: 'NEW', text: 'A screen of Type Live, in Settings → Outputs, shows Program, Preview, the multiview, a clean feed or any source.' },
      { kind: 'NEW', text: 'Switcher actions, for slides, macros and timers, do what the keys on the Live page do.' },
      { kind: 'NEW', text: 'Size, on a presentation’s right-click menu and in the editors’ Canvas tab, sets the size of slides, themes, props, message themes and stage layouts: an LED wall, an upright screen, a banner or any other.' },
      { kind: 'NEW', text: 'Output target and Alignment, in Settings → Outputs, give each output a part of a monitor, so one cable can feed two, three or four screens.' },
      { kind: 'NEW', text: 'Transition, under the props and under the messages, sets how they come up and go: None, Fade, Slide, Wipe, Zoom or Blur. It has a preview.' },
      { kind: 'NEW', text: 'Duplicate, on the right-click menu of a presentation or a folder.' },
      { kind: 'NEW', text: 'Find unused media, in Settings → General → Storage, lists the files that are not in the dock and not used anywhere.' },
      { kind: 'NEW', text: 'The assistant can work the Live page, change sizes and transitions, duplicate presentations and folders, and clean up media.' },
      { kind: 'CHANGE', text: 'Every text box of a theme can be renamed, hidden, locked and deleted. The slides that use the theme follow it.' },
      { kind: 'CHANGE', text: 'Deleting media asks what to delete: Delete cue removes it from the dock, and Move to Recycle Bin removes the file everywhere.' },
      { kind: 'CHANGE', text: 'A click on a message opens it. Show puts it up, and Hide takes it down.' },
      { kind: 'CHANGE', text: 'The settings of Recorder and Stream are in Settings → Live, as you had them.' },
      { kind: 'CHANGE', text: 'A recording or a stream that stops responding starts again by itself. What was recorded is kept.' },
      { kind: 'CHANGE', text: 'The Layers section of the editors is taller. Drag its divider to change the height.' },
      { kind: 'CHANGE', text: 'Dialogs, settings and messages have less text.' },
      { kind: 'FIX', text: 'Animated HTML layers no longer play in thumbnails, where they slowed the computer down.' },
      { kind: 'FIX', text: 'An edit to a presentation could undo itself.' },
      { kind: 'FIX', text: 'Exported slide images could be the wrong size, or have part of the slide cut off.' },
      { kind: 'FIX', text: 'AutoSermon could be signed out after a restart.' },
      { kind: 'FIX', text: 'The speech engine could fail to install on Windows.' },
      { kind: 'FIX', text: 'Remote transcription could start again by itself after Stop, if it was reconnecting.' },
      { kind: 'FIX', text: 'With an ATEM, a slide with a camera in it could stay off air when the camera showed the key color.' },
      { kind: 'FIX', text: 'A stock media search could fail while Wikimedia was busy.' }
    ]
  },
  {
    v: '1.0.17',
    date: 'December 24, 2026',
    title: 'Panels stay the way you left them',
    items: [
      { kind: 'FIX', text: 'A timer you open in the Timer tab stays open when you go to another tab or page, and after a restart.' },
      { kind: 'FIX', text: 'A message you open in the Messages tab stays open too, with what you typed in it.' },
      { kind: 'FIX', text: 'Each tab on the right opens where you last scrolled it.' },
      { kind: 'FIX', text: 'A column or the media dock, resized on the Presentation or Bible page, has the same size on the other.' },
      { kind: 'CHANGE', text: 'The Presentation and Bible pages show the same media dock, with the same shelf, filter and scroll position.' }
    ]
  },
  {
    v: '1.0.16',
    date: 'December 23, 2026',
    title: 'Timers of your own, slides that run by themselves, and a simpler app',
    items: [
      { kind: 'NEW', text: 'The Timer tab holds as many timers as you need. + New timer makes a Countdown, a Countdown to time or an Elapsed time, each with its own Start, Pause and Reset. Slides, props, messages and stage layouts can each show any of them.' },
      { kind: 'NEW', text: '+ Add action, in a timer’s settings, does something at a time on its clock: Show slide, a stage message, or anything a slide’s action can do. A countdown to midnight can change the slides for its last minute by itself.' },
      { kind: 'NEW', text: 'Go to next, above the slides, moves a presentation on after the seconds you choose. Loop to first slide starts it over at the end. A slide can have its own time, on its right-click menu.' },
      { kind: 'NEW', text: 'Import PowerPoint… asks how the slides come in: Images, exactly as PowerPoint shows them; Editable slides, in the deck’s own design, with text, pictures and shapes you can change; or Text only, in your default theme.' },
      { kind: 'NEW', text: 'Font family lists every font on the computer, with a search. A font with a number in its name, such as Bauhaus 93, now shows as itself.' },
      { kind: 'NEW', text: 'The outputs menu, under the Program preview, has a switch for each screen and for the web display.' },
      { kind: 'NEW', text: 'Disable, on a slide’s right-click menu. The slide still goes live on a click, but Next and the stage’s next slide pass over it.' },
      { kind: 'NEW', text: 'Settings → Inputs has Zoom, Pan and Tilt for each video input, and Auto framing, which keeps the person in the middle of the shot as they move.' },
      { kind: 'NEW', text: 'Slides fit inside, in the theme editor, keeps a full-screen picture or video inside a box of the theme, such as the space beside the camera.' },
      { kind: 'NEW', text: 'A timer on a slide can show its seconds alone, and Pulse each second.' },
      { kind: 'CHANGE', text: 'Quick import is now Import text…, for songs and any other presentation, in place of New song. Lines per slide splits words that have no blank lines in them.' },
      { kind: 'CHANGE', text: 'The Timer page is now Schedule: your schedules and their sessions. A schedule runs on one timer, chosen at the top of the page. The Session timer is in the Timer tab, and you can rename or delete it like any other.' },
      { kind: 'CHANGE', text: 'A session is linked to one thing, a presentation or a playlist. Auto follows it and puts its slides up, as it is sung or spoken. Its Trigger stays a choice of its own.' },
      { kind: 'CHANGE', text: 'Everything in the library is a presentation, with no Song or Presentation type to choose. Auto tells lyrics from their words. Section keys, such as C for the Chorus, work in any presentation that has the section.' },
      { kind: 'CHANGE', text: 'Every editor has one button, Done, and saves as you work. Themes, props, messages and stage layouts reach the screens on Done or Ctrl+S. Discard changes is on the ⋯ menu.' },
      { kind: 'CHANGE', text: 'Songs is gone from Auto live sends, in Settings: the presentation or playlist linked to a session goes live without it. To put one session’s slides up yourself, turn Slides off in that session’s Auto live.' },
      { kind: 'CHANGE', text: 'Next session moves Auto along with the timer, and a session you start by hand opens on its trigger, or on the first slide of what it is linked to.' },
      { kind: 'CHANGE', text: 'Settings is shorter. Options that few people changed are gone and work as they did by default. Features and Version are one page, General, and microphone and camera access is asked for on the pages that use them.' },
      { kind: 'CHANGE', text: 'The menus are shorter: + Add content no longer has a Bible verse, a slide’s menu no longer has Go live or Reflow, Edit service item is now Edit slide, Edit scripture theme is gone from the Program preview (a scripture theme opens in the theme editor, like any other), and a schedule is no longer built from a playlist. ▶ Present is gone from the Presentation toolbar: click a slide to send it live.' },
      { kind: 'CHANGE', text: 'The monitor each screen is on is chosen in Settings → Outputs → Screens. Choose Display, on the Output menu, and Open on Display, on the Program preview’s menu, are gone: they moved the first screen and no other.' },
      { kind: 'CHANGE', text: 'Blackout is gone from the Output menu, the hotkeys, MIDI and voice. Clear all (F1) makes the screens black.' },
      { kind: 'CHANGE', text: 'Stop server, in Settings → Network, turns the web display off too.' },
      { kind: 'CHANGE', text: 'The timer in the corner of a screen, in Settings → Outputs, is gone. Add a timer to a prop, a theme or a message instead.' },
      { kind: 'CHANGE', text: 'Highlighted words on a slide are amber unless you choose another color. Words you have highlighted already keep theirs.' },
      { kind: 'CHANGE', text: 'The stage message that showed by itself near the end of a session is now an action of the Session timer. One you had turned on is carried over.' },
      { kind: 'FIX', text: 'Going from one video to the next no longer stops the screens for a second or more.' },
      { kind: 'FIX', text: 'A song still being sung stays up when the next session begins.' },
      { kind: 'FIX', text: 'A session made with Duplicate takes its type from its new name. Until now it kept the type of the original, so a sermon copied from the singing had its verses held back.' },
      { kind: 'FIX', text: 'Auto follows a song you put up yourself from its first words.' },
      { kind: 'FIX', text: 'A long countdown on a slide stays inside its box.' },
      { kind: 'FIX', text: 'On the web display, a background video no longer jumps ahead when the slide changes while a timer is running.' },
      { kind: 'FIX', text: 'On the web display, a timer in a prop or a message theme counts instead of showing --:--, and a timer set to scale to fit stays inside its box.' },
      { kind: 'FIX', text: 'A long macro name no longer runs over the one beside it, and the tabs on the right fill their row.' },
      { kind: 'FIX', text: 'In a narrow window the search box gets shorter, so the account menu at the end of the header is no longer cut off.' },
      { kind: 'FIX', text: 'A Settings page opens at its top, not where the last page was scrolled to.' }
    ]
  },
  {
    v: '1.0.15',
    date: 'December 20, 2026',
    title: 'Backups without media files',
    items: [
      { kind: 'NEW', text: 'File → Back Up… asks whether to include the media files. With Include media files off, the backup has every item, look and setting but none of your pictures, videos and audio, so it is a few megabytes: made to move your changes to a computer that already has the same media. Its name ends in -no-media.' },
      { kind: 'NEW', text: 'Restoring a backup names any media file its slides, themes, props and messages use that this computer does not have. Add the same file to Media and it is back wherever it was used.' },
      { kind: 'NEW', text: 'The assistant can make a backup without the media files.' }
    ]
  },
  {
    v: '1.0.14',
    date: 'December 19, 2026',
    title: 'Macros, theme categories, and verses set in any theme',
    items: [
      { kind: 'NEW', text: 'Macros, a new tab on the right of the Presentation and Bible screens, runs a set of actions with one click, such as Clear all, a look and a walk-in track. Sort macros into collections, give each a color and an icon, and set Trigger on startup to run one each time AutoSermon opens. Right-click a macro to add an action, rename, duplicate or delete it.' },
      { kind: 'NEW', text: 'Add action, on a slide’s menu, has Macro, so a slide can run one as it goes live, and Audio, Switcher (cut to a source, run an ATEM macro, fade to black), Video input and Capture (start or end the stream, start or stop recording).' },
      { kind: 'NEW', text: 'Themes are filed in categories: System, My themes, Scripture, AI notes and any you make. Settings → Themes has a chip for each, + New category to make one, and Rename… and Delete on a chip’s right-click menu. Move to, on a theme’s menu, files it in another category, and deleting a category keeps its themes. Every theme menu lists the categories first.' },
      { kind: 'NEW', text: 'Scripture and AI notes themes are made in the theme editor, like any theme: a panel behind the verse, a logo, a camera beside it. In Settings → Outputs → Looks, each screen’s Scripture theme has Verse and Reference, to choose the boxes they go in, and its AI notes theme has Note and Label.' },
      { kind: 'NEW', text: 'Animations has a preview at the top that plays each change as you make it. Play entrance and Play exit play it there and on the canvas.' },
      { kind: 'NEW', text: 'The local API lists macros at GET /macros and runs one with POST /macros/trigger. The assistant can make, change and run macros, and file themes in categories.' },
      { kind: 'CHANGE', text: 'Slide themes, in the Themes menu, is now Theme. The scripture and AI notes theme editor is gone: those themes open in the theme editor. Every scripture and AI notes layout you had is carried over as a theme of the same name, in Scripture or AI notes, and every screen and look keeps it.' },
      { kind: 'CHANGE', text: 'Verse numbers and Show translation are in Settings → Bible & AI → General, for every screen.' },
      { kind: 'CHANGE', text: 'Light mode has darker text, clearer borders and buttons that stand out on white.' },
      { kind: 'CHANGE', text: 'Slide cards and rows show the slide’s name under the thumbnail. A click sends a slide live, and Edit slide is on its right-click menu and the E key.' },
      { kind: 'CHANGE', text: 'The tabs on the right go in layer order, top layer first: Audio, Messages, Props, Stage, Timer and Macros.' },
      { kind: 'CHANGE', text: 'Whether the timer shows on a screen is set by the theme in use: Show on screens, in the Timer tab, and Hide from display, on the Timer screen, are gone.' },
      { kind: 'CHANGE', text: 'Set up sample screens is no longer in Settings → Outputs. The assistant can still set them up.' },
      { kind: 'FIX', text: 'The Animations menu scrolls when its settings are taller than the window.' },
      { kind: 'FIX', text: 'A prop or message that leaves by the same effect it came in with, such as a wipe in and a wipe out, plays its exit instead of cutting out.' },
      { kind: 'FIX', text: 'A layer of a prop with no exit of its own leaves as its entrance left it: a line whose tail took it off no longer comes back to fade out with the rest.' },
      { kind: 'FIX', text: 'Escape in the theme editor closes an open menu before the editor, and a long theme name no longer pushes the editor’s list of themes sideways.' }
    ]
  },
  {
    v: '1.0.13',
    date: 'December 19, 2026',
    title: 'Livestream looks that move, and timers that count to each part’s end',
    items: [
      { kind: 'NEW', text: 'Animations, at the top of the slide, theme, prop and message theme editors, gives each layer an entrance and an exit made of several effects played together: Fade, Rise, Drop, Slide, Wipe, Grow, Zoom, Scale, Pop, Turn, Blur and Flicker. Each has its own Delay, Duration and Ease, a custom curve included, and comes from an edge, a corner or the center. A text box can come in By line, By word or By letter: in order, from the end, from the middle or at random.' },
      { kind: 'NEW', text: 'A wipe can have a Tail, so a line runs across and is gone, and Inside its box makes a tag rise from behind a panel’s edge: the pieces of a broadcast lower third.' },
      { kind: 'NEW', text: 'While up keeps a layer moving once it is in: Pulse, Float, Spin, Breathe or Shine. New words sets how a text box that stays up from slide to slide changes its words: Cut, Cross-fade, or Exit, then entrance. Build again on each slide plays a layer’s entrance with every slide.' },
      { kind: 'NEW', text: 'QR code, in the editor’s tools: a link a phone can open from the screen or the stream. Shapes can have a Gradient fill and there is a Parallelogram shape. Layers can have a Shadow, and a Video input a Border and Framing (Zoom, X and Y).' },
      { kind: 'NEW', text: 'In the theme editor’s Slide tab, Verses shows the Bible verses on the screens you tick in this theme, and Then move to sets another theme it moves to after a number of seconds: full screen as the verse is read, then beside the camera. Look change, in Animations, sets how fast the layers both themes have move to their new places.' },
      { kind: 'NEW', text: 'Settings → Stream → Switcher → Graphics: choose the Screen plugged into the ATEM and its Input. Cut to it for full-screen looks switches the program to that input while a look fills the frame, when a key of it is on air, and back as the look goes. The ATEM’s program camera is never shown on that screen, so it cannot feed back into itself.' },
      { kind: 'CHANGE', text: 'A session’s countdown runs to the end of its part: its Start time plus its Duration, or its Duration from when the part really began. A part the timer moves to late no longer gets its whole length again.' },
      { kind: 'CHANGE', text: 'The timer moves to the wrong part less often, and a special number in the order of service is followed as singing or as talk, whichever it is.' },
      { kind: 'CHANGE', text: 'Bible verses go up sooner, when a verse number can only be that verse, at the first verse of a range, and when a verse is read from its first word.' },
      { kind: 'CHANGE', text: 'A song sung to its end comes down 15 to 25 seconds after its last words, and a song taken down while nobody sings stays down until it is sung again.' },
      { kind: 'CHANGE', text: 'Sermon slides follow more surely: three words in a row of the next slide take the deck there, and a slide reached on its own words stays.' },
      { kind: 'CHANGE', text: 'The timer’s digits change on the second on every screen. The web display and the remote show the same second as the screens, and a clear on the web display takes the slide down at once, as in the room.' }
    ]
  },
  {
    v: '1.0.12',
    date: 'December 13, 2026',
    title: 'Function-key clears, updates at launch, and video sound with the screens off',
    items: [
      { kind: 'NEW', text: 'The clears are on the function keys, as in ProPresenter: F1 Clear All, F2 Clear Slide, F3 Clear Media, F4 Clear Props, F5 Clear Audio and F6 Clear Messages. They work while you type in a box. Edit slide moved from F2 to Ctrl+E (⌘E on Mac). A clear key you had changed yourself stays as it was, and Shift with a letter now goes to that song section, as the letter alone does.' },
      { kind: 'NEW', text: 'When a new version is out, What’s new opens a few seconds after AutoSermon starts. It waits while the screens are on or transcription is running.' },
      { kind: 'NEW', text: 'NVIDIA Nemotron 160 ms + Parakeet, in Settings → Transcription, for computers with 12 or more logical processors: words, and so Bible references, reach the screen about a fifth of a second sooner, for about two and a half times the processor and another 660 MB.' },
      { kind: 'NEW', text: 'If transcription falls behind the room during a service, AutoSermon says so once.' },
      { kind: 'CHANGE', text: 'A video’s sound plays while the screens are off, so you can test it before the screens are connected.' },
      { kind: 'CHANGE', text: 'While you type in a box, the function keys and shortcuts with Ctrl (⌘ on Mac) still work, and the other keys type. Esc leaves the box.' },
      { kind: 'CHANGE', text: 'Files added to the media dock go after the files already on the shelf, and the dock scrolls to them.' },
      { kind: 'CHANGE', text: 'Quick import remembers the sermon or playlist you chose last.' },
      { kind: 'CHANGE', text: 'In search (Ctrl+K, ⌘K on Mac), after Enter adds a result to the playlist, the words are selected, so the next search types over them.' },
      { kind: 'CHANGE', text: 'Songs follow a little more of what is sung, and the timer moves on to the next part of the service a little sooner.' },
      { kind: 'FIX', text: 'On a Mac, ⌫ deletes the rows or tiles picked together, and ⌘⌫ deletes the one selected, in the library, the media dock and the presentation.' },
      { kind: 'FIX', text: 'Psalm 119’s verses past 100, said as “one oh five” or “one sixty five”, and psalms said as “one oh three”, are followed as they are said. Psalm 119:1 went up first.' },
      { kind: 'FIX', text: 'A verse said again, whose book the speech model misheard as another, no longer replaces it on the screens.' },
      { kind: 'FIX', text: 'A citation such as “James one twenty two, twenty three to twenty five” goes up as it is said, not when the words settle.' }
    ]
  },
  {
    v: '1.0.11',
    date: 'December 12, 2026',
    title: 'A passage a verse at a time, Audience and Stage, and surer auto control',
    items: [
      { kind: 'NEW', text: 'A Bible passage goes up one verse at a time, from its first verse, so the words stay large. With Auto live on, the next verse goes up as it is read: as the reader reaches it, on “next verse” or “go on to verse 31”, or at a verse they skip to. To send a passage as one screen, turn off Show a passage one verse at a time in Settings → Bible & AI → Detection, under Reading.' },
      { kind: 'NEW', text: 'Audience and Stage in the header turn the audience screens and the stage screens on and off separately, so the stage screen can stay up while the audience screens go off. The Output menu has Audience On, Audience Off, Stage On and Stage Off.' },
      { kind: 'NEW', text: 'A message whose text has {Timer} shows the timer under it in the Messages tab, with Reset and Start, and its type and time under the arrow. Insert, beside the text, is now Add token.' },
      { kind: 'NEW', text: 'Error reports, in Settings → Account: when turned on, AutoSermon sends the errors it logged within the hour, with the error message, where in the app, the code location, how often, the version and the operating system. Quoted words, paths, web and email addresses are taken out first. Off unless you turn it on.' },
      { kind: 'NEW', text: 'PowerPoint import keeps the words of SmartArt diagrams, in the diagram’s place, and sermon slides with diagrams are followed by them.' },
      { kind: 'CHANGE', text: 'Auto live leaves scripture quoted in passing, in a prayer or the notices with no chapter named shortly before, in Detected for you to send, marked Held back.' },
      { kind: 'CHANGE', text: 'Songs put up fewer wrong lines and fewer slides while nobody is singing.' },
      { kind: 'CHANGE', text: 'Sermon slides are followed by what the words mean as well as by the words themselves, and a slide headed Lesson 3 or Reason two goes up when that point is named. A 34 MB model downloads the first time a sermon deck is followed.' },
      { kind: 'CHANGE', text: 'The Timer follows the parts of the service more closely: a 22 MB sound model, downloaded with the speech engine, tells singing from speech.' },
      { kind: 'CHANGE', text: 'The Size slider on the Presentation screen draws slides at the size chosen, from the left of each row. At its right end one slide fills the width.' },
      { kind: 'CHANGE', text: 'In the slide editor, the theme editors and screen looks, layers and backgrounds take a picture or a video as one choice, Media. The file chosen sets which.' },
      { kind: 'CHANGE', text: 'Add content, new songs and imports offer the folder and playlist you chose last, after a restart too, with songs’ folder kept apart.' },
      { kind: 'CHANGE', text: 'The live transcript is on the Bible screen only. The Presentation screen’s left column is the library, with requests from the room under it when there are any.' },
      { kind: 'CHANGE', text: 'Output on at launch, in Settings → Outputs, is now Screens on at launch.' },
      { kind: 'FIX', text: 'Installing the speech models stopped at “The download was incomplete” from 7 November, when one of the models was published again as a different file. Each model is now fetched from the exact version AutoSermon was tested with.' },
      { kind: 'FIX', text: 'Applying a theme with no place of its own for the words, such as Clean, after Lower third left the words at the bottom. They go back where a new slide has them.' },
      { kind: 'FIX', text: 'A menu open as the page changed, such as the transcript’s, stayed on the screen until AutoSermon was restarted.' },
      { kind: 'FIX', text: 'Settings, a screen or an editor opened in the first seconds after AutoSermon started could start over a moment later and lose what was on it, such as a MIDI mapping being taught when a device was plugged in.' },
      { kind: 'FIX', text: 'Computers signed in through the browser were all listed as Windows, with no version, in your account’s devices.' }
    ]
  },
  {
    v: '1.0.10',
    date: 'November 5, 2026',
    title: 'Snapping in the editors, sound for slide videos, and more remembered',
    items: [
      { kind: 'NEW', text: 'In the slide, theme, props and message editors, a layer being moved or resized snaps to the slide’s edges and centre and to the edges and centres of other layers, with a guide line where they meet. Hold Alt (⌥) to move freely, or turn off Snap to slide and objects in the Canvas tab. A layer can no longer be dragged completely off the slide. Stage layouts and scripture theme regions snap the same way.' },
      { kind: 'NEW', text: 'Drag a box from beside the slide, or from an empty part of it, to select every layer it touches. Stage layouts can be selected the same way.' },
      { kind: 'NEW', text: 'The stage message can show by itself: turn on Show automatically in the Stage tab, choose the words (Time up) and how many minutes before the timer ends, and Hide when the timer is reset takes it down at Reset or at the next session. It works when you run the timer and when Auto runs the service, and never replaces a message you typed.' },
      { kind: 'CHANGE', text: 'Video on a slide plays its sound: new video layers, and videos dropped onto a presentation, have Play sound on. With no clip on the media layer, Sound and volume in the media controls change the live slide’s video.' },
      { kind: 'CHANGE', text: 'Remembered after a restart: the media dock’s Sound and volume, the screen chosen under the Program preview, the stage message’s words, the open playlist, item and page, and the timer’s Hidden switch.' },
      { kind: 'CHANGE', text: 'The chapter browser takes short forms and the start of a book’s name, such as Songs 2 or ez 3, and a book name alone opens its first chapter.' },
      { kind: 'CHANGE', text: 'The Presentation size slider goes up to 1200 px, and slides widen to fill each row instead of leaving space at the right.' },
      { kind: 'FIX', text: 'With one of several monitors unplugged, a screen could open on another screen’s monitor. Each screen now knows its monitor by name, size and place in the display arrangement.' },
      { kind: 'FIX', text: 'A picture added to the media dock could get a black thumbnail until a restart, or for good. Its thumbnail is now drawn again, transparent pictures show on a checkerboard, and black thumbnails left from before are remade.' }
    ]
  },
  {
    v: '1.0.9',
    date: 'October 21, 2026',
    title: 'AutoSermon opens reliably on Windows',
    items: [
      { kind: 'FIX', text: 'On some Windows computers AutoSermon started without its window: it showed in Task Manager but never on screen. It now opens every time, and output screens and Identify appear reliably on those computers too.' }
    ]
  },
  {
    v: '1.0.8',
    date: 'October 19, 2026',
    title: 'Playlists you scroll through, a Reflow editor, and a faster app',
    items: [
      { kind: 'NEW', text: 'A playlist scrolls through all its items, one after another, each under its own bar with its name, + for a new slide and its menu, as in ProPresenter. Click a playlist row to jump to its item. An item opened from a library folder still shows on its own.' },
      { kind: 'NEW', text: 'Reflow edits every slide’s words in one list, under its number and group, beside the slides they make. Insert slide break (Alt+Enter) splits a slide at the cursor and Backspace at a slide’s start joins it to the one before, keeping a song’s arrangement in step. Open it with Reflow beside Edit slide, from the slide or item menu, or with Ctrl+R (⌘R).' },
      { kind: 'NEW', text: 'Pick several rows in a library folder or a playlist with Shift and Ctrl (⌘), then add them to a playlist, move them to a folder, set their type or theme, export or delete them together.' },
      { kind: 'CHANGE', text: 'Pictures and videos added in the slide editor, with Insert media, for a slide’s action or as a theme’s background stay with what uses them and no longer fill the media dock. Deleting a file from the dock that slides still use keeps it for them.' },
      { kind: 'CHANGE', text: 'A session follows only the playlist and presentation it names in Timer: one that names none puts no song up. Turn on Follow songs outside the session, in Settings → Bible & AI → General, to follow the service’s other songs as before.' },
      { kind: 'CHANGE', text: 'Faster: AutoSermon opens about a third sooner, switching back to Presentation takes half the time, the slide editor opens on a 300-slide item in about a fifth of the time, resizing thumbnails is several times smoother, search answers sooner, and saving a song in a large library no longer stalls the app.' },
      { kind: 'CHANGE', text: 'Dialogs take the keyboard as they open, so keys pressed in them never move the live slide, and Escape closes only the newest menu or dialog.' },
      { kind: 'FIX', text: 'A screen that could not draw a slide went blank for the rest of the service; it now leaves that slide out and shows the next. A screen added after a look was made is part of every look.' },
      { kind: 'FIX', text: 'Many more fixes across the screens, the deck, the editors, the media dock, the stream, the phone remote and the assistant.' }
    ]
  },
  {
    v: '1.0.7',
    date: 'October 13, 2026',
    title: 'Video inputs, an Audio tab, playlist folders and screens you can identify',
    items: [
      { kind: 'NEW', text: 'Video inputs: show a camera or capture card live on the screens, beneath the media, from Video inputs in the media dock. Set them up, with their sound, in Settings → Inputs. A Video input layer puts one inside a slide or a theme.' },
      { kind: 'NEW', text: 'The Audio tab, beside Props, Messages, Stage and Timer, plays the media library’s audio files out of this computer, with Previous, Next, Repeat and volume. Clear audio is Shift+U.' },
      { kind: 'NEW', text: 'Playlist folders: keep playlists in folders, and drag playlists and folders into the order you want.' },
      { kind: 'NEW', text: 'Identify, in Settings → Outputs, shows each monitor its number, colour and screen name for a few seconds, beside a map of the monitors as the computer arranges them.' },
      { kind: 'NEW', text: 'In search, Ctrl+Enter (⌘Enter on a Mac) or Add to playlist adds the highlighted result to the open playlist.' },
      { kind: 'CHANGE', text: 'The output comes on as AutoSermon opens when a screen that is switched on is on another monitor or is a placeholder. Turn off Output on at launch, in Settings → Outputs, to keep it off.' },
      { kind: 'CHANGE', text: 'On the Bible screen, the arrow keys step through the verses. While a verse is on the screens, the next or previous one goes live without Enter.' },
      { kind: 'CHANGE', text: 'An item opened from search is shown in its folder or playlist, scrolled into view.' },
      { kind: 'CHANGE', text: 'Deleting a folder deletes the folders and items in it too, after asking. Settings → Recovery restores the folder with everything it held. Folders are listed A–Z.' },
      { kind: 'CHANGE', text: 'The session editor’s Songs, Presentation, Service item and Slide lists are searchable and grouped by folder.' },
      { kind: 'CHANGE', text: 'Service playlist is gone from the Songs list, and songs are followed only from a playlist the order of service names. An order of service that names none no longer sings from the library’s first playlist: edit its singing item in Timer and choose one under Songs. An item with None follows the playlist another item names.' },
      { kind: 'FIX', text: 'On a Mac, the Dock and menu bar no longer hide while AutoSermon is open.' },
      { kind: 'FIX', text: 'The Service assets and Presentations folders can be deleted.' },
      { kind: 'FIX', text: 'On the Bible screen, the arrow keys no longer move the presentation’s slides.' }
    ]
  },
  {
    v: '1.0.6',
    date: 'October 8, 2026',
    title: 'Auto live during a service, timers that wait for Reset, PowerPoint on a Mac',
    items: [
      { kind: 'NEW', text: 'PowerPoint on a Mac: with PowerPoint installed, each slide comes in as a picture of the slide, as on Windows. The first import asks to let AutoSermon control PowerPoint.' },
      { kind: 'NEW', text: 'Stage screens: Current slide and Next slide pictures can use any audience screen’s theme and look, chosen under Screen.' },
      { kind: 'NEW', text: 'Each detected verse shows the version its words are in.' },
      { kind: 'CHANGE', text: 'Auto live can be turned off while Auto runs the service, in the Detected panel or the Auto menu. Nothing then goes up or comes down by itself, and the Auto button turns amber.' },
      { kind: 'CHANGE', text: 'A chapter heard without its verse still comes up at its first verse, now marked Held back for you to send: Auto live no longer puts it on the screens.' },
      { kind: 'CHANGE', text: 'A new countdown type, length or target time, on the Timer screen or in the Timer tab, waits for Reset instead of reaching the screens as you type.' },
      { kind: 'CHANGE', text: 'The Presentation screen stays as you left it when you switch to another screen and back.' },
      { kind: 'CHANGE', text: 'A verse loaded in the chapter browser, such as Revelation 22:11, is scrolled to the top of the list.' },
      { kind: 'FIX', text: 'Countdown to time can be typed by hand again; a half-typed time was put back every second.' },
      { kind: 'FIX', text: 'Slide changes no longer flicker while pictures load.' },
      { kind: 'FIX', text: 'On a Mac, an import PowerPoint could not draw says what to allow in System Settings.' }
    ]
  },
  {
    v: '1.0.5',
    date: 'October 7, 2026',
    title: 'Search with a preview, a Themes menu and songs in Auto live',
    items: [
      { kind: 'NEW', text: 'Search lists each song or presentation once. One found by its words shows the line and opens on that slide. Beside the results, as ProPresenter has it: the highlighted item’s words or slides, a playlist’s running order or a verse, and Open.' },
      { kind: 'NEW', text: 'Themes in the header opens any slide, scripture or AI notes theme, message theme, prop or stage layout in its editor.' },
      { kind: 'NEW', text: 'Songs is one of Auto live’s choices, for an item of the service and in Settings → Bible & AI. An item set to Nothing puts nothing up, songs included, and one can leave out Songs to put them up by hand.' },
      { kind: 'NEW', text: 'Right-click a message and choose Edit theme to change the look it is shown in.' },
      { kind: 'NEW', text: 'Import files reads Zefania and OpenSong XML Bibles (.xml, .xmm), the ones other church programs use, and a .zip holding them. A long file name gives a short name: Bible_English_NKJV.zip installs as NKJV.' },
      { kind: 'CHANGE', text: 'Auto live starts with Songs and Verses. Points, applications and quotes go up by themselves only once you turn them on in Settings → Bible & AI; a setting you changed is kept.' },
      { kind: 'CHANGE', text: 'The themes, scripture themes and stage layouts that come with AutoSermon can be renamed and deleted, and one deleted stays deleted.' },
      { kind: 'CHANGE', text: 'The assistant puts a picture or video on a slide as a layer you can move and size, and in the background only when you ask for one.' },
      { kind: 'CHANGE', text: 'A PowerPoint deck drawn by PowerPoint comes in as a picture layer filling each slide, not as its background.' },
      { kind: 'CHANGE', text: 'A menu entry you cannot use now is greyed, and the editors say why when you point at it.' },
      { kind: 'FIX', text: 'Opening AutoSermon could sign the computer out while it still showed the account, and AutoSermon Cloud then asked to sign in.' },
      { kind: 'FIX', text: 'A scripture theme’s text box opacity set by the assistant now shows on the screens.' },
      { kind: 'FIX', text: 'The Automatic switching choices on the Stream page fill their bar.' }
    ]
  },
  {
    v: '1.0.4',
    date: 'October 6, 2026',
    title: 'Smooth slide changes, media controls and lighter videos',
    items: [
      { kind: 'NEW', text: 'Media controls above Props, Messages and Stage: play, pause, restart, back and forward 10 seconds, position, loop, sound and volume. Every screen and the browser display follow them.' },
      { kind: 'NEW', text: 'Videos larger than 1080p play from a lighter copy made in the background, and a video that sticks starts again where it was. Settings → Outputs → Screens → Video sets the size: 1080p, 720p or the original.' },
      { kind: 'NEW', text: 'One clipboard for every editor: a layer copied in one theme pastes into another theme, a prop, a message theme or a slide, and text boxes go between stage layouts and themes. A layer dragged onto another theme in the editor’s list is copied there.' },
      { kind: 'NEW', text: 'Visibility in the Layer tab, as ProPresenter has it: a layer shows only while a text box has text, or has none, so a theme’s accent bar can go with the words and leave a blank slide alone.' },
      { kind: 'NEW', text: 'Rename a slide from its menu in the editor or the slide grid, or double-click its name in the editor.' },
      { kind: 'NEW', text: 'The scripture theme’s text box can have rounded corners.' },
      { kind: 'CHANGE', text: 'Slide changes no longer dip: what two slides share stays on the screen, a text box takes its new words at once, the same background keeps playing, and only what changes fades in. From verse to verse, only the words fade.' },
      { kind: 'CHANGE', text: 'New slides take the item’s theme, or the default theme when the item has none.' },
      { kind: 'CHANGE', text: 'A theme’s pictures and shapes sit under the slide’s own words and pictures, so a banner stays behind its title and a slide’s full-screen picture covers an accent bar. The theme editor keeps the order you set, and Bring to front keeps a logo on top.' },
      { kind: 'CHANGE', text: 'The assistant knows a screen or look with no slide theme as As designed, and can set it.' },
      { kind: 'FIX', text: 'A 4K video background no longer freezes when it plays on two screens.' },
      { kind: 'FIX', text: 'Lists of slide pictures in the editors and the Props tab no longer jump up and down.' },
      { kind: 'FIX', text: 'Picking one screen in the program preview fills the space at once instead of growing into it.' }
    ]
  },
  {
    v: '1.0.3',
    date: 'October 5, 2026',
    title: 'Themes by name, a Timer tab and steadier screens',
    items: [
      { kind: 'NEW', text: 'Themes style a slide’s text boxes by name, as ProPresenter does: Text, Title, Subtitle, Reference or your own names such as points-title, each with its own style and place.' },
      { kind: 'NEW', text: 'A name that says what a box is lines up by itself: points-title takes the theme’s Title, points-text or Lyrics its words, so ProPresenter slides need no renaming.' },
      { kind: 'NEW', text: 'The built-in themes have a Title box, and Save as theme makes a theme from a slide’s own title and words.' },
      { kind: 'NEW', text: 'A text box background has its own colour and rounded corners.' },
      { kind: 'NEW', text: 'A Timer tab beside Props, Messages and Stage sets, starts and resets the timer, and starts the schedule’s sessions, without leaving the slides.' },
      { kind: 'CHANGE', text: 'Text boxes AutoSermon makes are named Text, and ProPresenter songs come in that way, so themes find them; songs already in the library are renamed once.' },
      { kind: 'CHANGE', text: 'The assistant answers only about AutoSermon and the service.' },
      { kind: 'CHANGE', text: 'The Looks card no longer shows a second Live label beside the look in use.' },
      { kind: 'FIX', text: 'A video on the screens no longer freezes while the desk is busy switching screens or editing.' },
      { kind: 'FIX', text: 'Switching between Presentation and Bible no longer flickers: the selected slide, the program preview and the columns stay where they are.' }
    ]
  },
  {
    v: '1.0.2',
    date: 'October 4, 2026',
    title: 'Streaming, looks, stage screens and an assistant that runs the app',
    items: [
      { kind: 'NEW', text: 'Stream: the app streams to YouTube or any RTMP server from the cameras on the computer, with the lyrics and scripture over the picture.' },
      { kind: 'NEW', text: 'A Blackmagic ATEM switcher on the Stream page, with its multiview and its full panel: keys, transitions, macros, audio and recording.' },
      { kind: 'NEW', text: 'Automatic camera switching by rules, in Assist or Auto, with people and movement seen on the computer or by an AI model.' },
      { kind: 'NEW', text: 'Looks: saved sets of layers and themes for every audience screen, switched from a slide, the Output menu or the Program preview.' },
      { kind: 'NEW', text: 'ProPresenter presentations come in as they were designed, with their pictures, text and shapes as layers.' },
      { kind: 'NEW', text: 'Stage screens: current and next slide, notes, clock, timer and a stage message, in layouts made in the stage editor. A screen can show another screen live.' },
      { kind: 'NEW', text: 'Slide actions: a slide can clear a layer, start a timer, show a prop or message, or change the look or stage layout as it goes live.' },
      { kind: 'NEW', text: 'Fit modes for media: Fit, Fill, Stretch, Blur and Custom, set per file in the new media bin.' },
      { kind: 'NEW', text: 'The assistant can do anything you can do in the window, and asks before it removes or changes anything.' },
      { kind: 'NEW', text: 'Command or Ctrl picks several layers at once in the editors.' },
      { kind: 'NEW', text: 'Lock a layer in place, and rotate one by typing the degrees or dragging its handle, in the slide editor.' },
      { kind: 'NEW', text: 'A video on a slide can play its sound on the audience screens, and a video background has Autoplay, Loop and Play sound.' },
      { kind: 'NEW', text: 'Layer entrances (Fade, Rise and Zoom) play on the screens as a slide appears.' },
      { kind: 'NEW', text: 'Unsaved changes in the editors are kept as you work, and offered back after a crash or a power cut.' },
      { kind: 'NEW', text: 'Quick timer (Shift+Space) starts a countdown of the length you choose without leaving the screen you are on.' },
      { kind: 'NEW', text: 'An anonymous daily check-in, with the version and country only, which you can turn off in Settings → Account.' },
      { kind: 'NEW', text: 'An update shows a window while it installs, so the app is not mistaken for closed.' },
      { kind: 'CHANGE', text: 'A screen keeps its setup while its monitor is unplugged, shown as disconnected, and takes it up again when the monitor is back.' },
      { kind: 'CHANGE', text: 'Lighter on small computers: quicker to start, and less memory and processor during a service.' },
      { kind: 'CHANGE', text: 'Session types any church uses: Songs, Sermon, Prayer, Scripture reading, Communion, Announcements, Offering, Closing.' },
      { kind: 'CHANGE', text: 'A song sung before the sheet reaches its item is found in that item’s playlist.' },
      { kind: 'CHANGE', text: 'A sermon without slides stays on the sermon past its printed end while scripture is still being read.' },
      { kind: 'CHANGE', text: 'Shorter, plainer words across the app.' },
      { kind: 'CHANGE', text: 'A theme keeps its words’ opacity, rotation and entrance, and a text look changes only the colour, weight, case, spacing, outline and shadow.' },
      { kind: 'CHANGE', text: 'Back Up’s shortcut is ⌥⌘B on a Mac only; on Windows and Linux, Ctrl+Alt+B is AltGr+B on many keyboards.' },
      { kind: 'CHANGE', text: 'The library and search no longer show a colour dot beside each item, and every slide is designed at 1920×1080.' },
      { kind: 'FIX', text: 'Two copies of one song no longer flip the screens back and forth, and testimonies and prayers no longer put a song up.' },
      { kind: 'FIX', text: 'A song still being sung stays up when the printed time moves the service on.' },
      { kind: 'FIX', text: 'Verses: the end of a range, a list of chapters, a corrected reference and a verse one said outright are read as they were meant.' },
      { kind: 'FIX', text: 'Stopping transcription when the speech engine is behind no longer closes the app.' },
      { kind: 'FIX', text: 'A presentation’s slides reach every screen as designed, and a screen’s theme replaces only their background.' },
      { kind: 'FIX', text: 'On a Mac the header makes room for the window buttons again.' },
      { kind: 'FIX', text: 'From image makes a schedule of its own instead of replacing the open one, and Duplicate in the theme editor copies the theme you clicked.' },
      { kind: 'FIX', text: 'A removed Bible no longer keeps its star, the open item is outlined in the library, and the transcript no longer covers the list.' },
      { kind: 'FIX', text: 'Fixes across the settings, menus, editors and screens, found by testing every control on Windows, Mac and Linux.' }
    ]
  },
  {
    v: '1.0.1',
    date: 'September 30, 2026',
    title: 'Props, messages and a library that holds the playlists',
    items: [
      { kind: 'NEW', text: 'Props: lower thirds, logos and scrolling tickers that stay above the slides until you take them down, made in the props editor.' },
      { kind: 'NEW', text: 'Messages: a line over everything else for a while, with blanks you fill in, sent from the desk or from a phone.' },
      { kind: 'NEW', text: 'Each screen can show its own layers: media, slides, props and messages.' },
      { kind: 'NEW', text: 'Clear buttons for each layer, in the order they stack, beside Clear all.' },
      { kind: 'NEW', text: 'Sign in, and AI works through AutoSermon Cloud without a key of your own.' },
      { kind: 'NEW', text: 'When the preacher names an installed Bible version, it becomes the one in use.' },
      { kind: 'NEW', text: 'Select several media files at once, and move, delete or add them as slides together.' },
      { kind: 'CHANGE', text: 'The Library tab holds the playlists beside the folders.' },
      { kind: 'CHANGE', text: 'The built-in scripture, AI notes and screen themes have no background, so the media layer shows behind them. Livestream keeps its green.' },
      { kind: 'CHANGE', text: 'On Windows and Linux, the menus sit in the window’s own title bar.' },
      { kind: 'CHANGE', text: 'The Service tab is now Presentation, and Scripture theme is on the Bible screen.' },
      { kind: 'CHANGE', text: 'ProPresenter songs come in with no background, as in ProPresenter, and a presentation’s pictures and videos stay with its slides, out of Media.' },
      { kind: 'CHANGE', text: 'Double-clicking a media tile no longer adds a slide; drag it onto the slides or choose Add as slide.' },
      { kind: 'FIX', text: 'A new schedule asks for its name and leaves the one you had loaded; click the schedule’s name beside Timer to rename it.' },
      { kind: 'FIX', text: 'Pictures imported with the app open show at once, on slides and on the media layer.' },
      { kind: 'FIX', text: 'PowerPoint imports go to the library folder you choose, and their slide pictures stay out of Media.' },
      { kind: 'FIX', text: 'Setup no longer picks the operator’s own screen for the output.' },
      { kind: 'FIX', text: 'A slide’s own Theme entry changes that slide only.' },
      { kind: 'FIX', text: 'In the Microsoft Store version, Show in folder and the recordings and log folders open where the files are.' }
    ]
  },
  {
    v: '1.0.0',
    date: 'September 28, 2026',
    title: 'The first release',
    items: [
      { kind: 'NEW', text: 'Transcribes the service on the computer it runs on, with no account and no internet: NVIDIA Nemotron and Parakeet, or Whisper.' },
      { kind: 'NEW', text: 'Puts a verse on screen as it is read: references said aloud, and passages quoted without one.' },
      { kind: 'NEW', text: 'Follows the song the room is singing, line by line, from the service playlist.' },
      { kind: 'NEW', text: 'Runs the order of service: each item on its printed time, a singing item held while the room still sings, and the sermon slides followed as they are preached.' },
      { kind: 'NEW', text: 'Slides, lyrics, media, timers and recording, on every screen the church has.' },
      { kind: 'NEW', text: 'Imports a ProPresenter library and PowerPoint presentations.' },
      { kind: 'NEW', text: 'Runs on Windows, on Mac (Apple silicon and Intel, signed and notarized) and on Linux.' },
      { kind: 'NEW', text: 'Updates itself: a new version shows in the header, with what is new and one click to install it.' }
    ]
  }
]

export const CONTACTS: Array<{ k: string; v: string }> = [
  { k: 'Support, partnerships and Scale', v: CONTACT_EMAIL }
]

export const NAV: Array<[string, string]> = [
  ['/features', 'Features'],
  ['/pricing', 'Pricing'],
  ['/docs', 'Docs'],
  ['/changelog', 'Changelog'],
  ['/download', 'Download']
]

export const FOOTER: Array<{ name: string; links: Array<[string, string | null]> }> = [
  {
    name: 'Product',
    links: [
      ['Features', '/features'],
      ['Pricing', '/pricing'],
      ['Download', '/download'],
      ['Changelog', '/changelog']
    ]
  },
  {
    name: 'Resources',
    links: [
      ['Documentation', '/docs'],
      ['Contact', '/contact']
    ]
  },
  {
    name: 'Account',
    links: [
      ['Sign in', '/sign-in'],
      ['Create account', '/sign-up'],
      ['Workspace', '/workspace'],
      ['Terms', '/terms'],
      ['Privacy', '/privacy']
    ]
  }
]
