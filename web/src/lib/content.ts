import { CONTACT_EMAIL } from './plans'
/**
 * Marketing copy, lifted from the design canvas.
 *
 * Kept as data rather than inlined in each page so the pricing table, the
 * feature grid and the docs sidebar all read from one place — and so the plan
 * bullets stay next to `plans.ts`, which the gateway enforces.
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
    body: 'AutoSermon takes any audio input the computer can hear. Local transcription runs offline; cloud transcription is more accurate and included on paid plans.'
  },
  {
    n: '02',
    title: 'Preach normally',
    body: 'Direct references ("turn to Romans 8") and paraphrases ("all things work together for good") are both detected, scored, and queued with the right translation.'
  },
  {
    n: '03',
    title: 'Verse goes live',
    body: 'Auto mode shows the top match instantly. Confirm mode waits for one key press from your volunteer. Either way it lands on the audience display, a browser output, or ProPresenter.'
  }
]

export interface Feature {
  tag: string
  title: string
  body: string
}

export const FEATURES: Feature[] = [
  {
    tag: 'DETECTION',
    title: 'Paraphrase matching',
    body: 'A tunable threshold decides how loosely a spoken phrase can match a verse before it is surfaced.'
  },
  {
    tag: 'BIBLE',
    title: 'Public-domain translations',
    body: 'Install any of the public-domain translations from the built-in catalogue, or import your own. Switch per service or per verse, with a chapter browser and full-text search.'
  },
  {
    tag: 'SLIDES',
    title: 'Slide & layout editor',
    body: 'Text, timers, media, icons, shapes, raw HTML. Themes and templates keep every service consistent.'
  },
  {
    tag: 'SERVICE',
    title: 'Order of service',
    body: 'Playlists of songs, verses, announcements and media. Drag to reorder, arrow keys to advance.'
  },
  {
    tag: 'RECORD',
    title: 'Recorder & AI notes',
    body: 'Record the sermon and get key points, quotes and a recap slide deck when it ends.'
  },
  {
    tag: 'OUTPUT',
    title: 'Web output & ProPresenter',
    body: 'Send the audience view anywhere: as many displays as your computer has, a browser link any machine on the network can open, or text files ProPresenter watches.'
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
    tag: 'DETECTION',
    title: 'Hears the reference. Hears the paraphrase too.',
    body: 'Most tools match "John 3:16" when it is spoken. AutoSermon also matches "God so loved the world that he gave his only son" and knows which translation the pastor is quoting from.',
    points: [
      'Adjustable paraphrase and confidence thresholds',
      'Auto mode or confirm-before-show mode',
      'Context suggestions for the surrounding passage'
    ],
    shot: 'Live transcript with detected verses',
    image: '/shots/detection.png'
  },
  {
    tag: 'PRESENTATION',
    title: 'A real slide editor, not a text box.',
    body: 'Layered text, timers, images, video, icons, shapes and HTML blocks. Save layouts as themes and reuse them across every service.',
    points: ['Layers panel and HTML inspector', 'Theme and template import', 'Per-item theming from the order of service'],
    shot: 'Slide editor with layers panel',
    image: '/shots/editor.png'
  },
  {
    tag: 'SERVICE',
    title: 'Timer, recorder and schedule in the same window.',
    body: 'Volunteers should not have to juggle four apps. The service timer, recorder and Bible panel sit next to the slides as top-level tabs.',
    points: [
      'Countdown and elapsed timers on the audience display',
      'Sermon recording with AI key points',
      'Import a schedule from a spreadsheet or a photo of the run sheet'
    ],
    shot: 'Timer and Recorder tabs',
    image: '/shots/timer.png'
  },
  {
    tag: 'AI',
    title: 'Bring your own model, or use ours.',
    body: 'AutoSermon Cloud is included with credits on every plan. Prefer OpenAI, Anthropic or a local model? Pick the provider in Settings and the app adapts.',
    points: ['Provider and model picker', 'Local models for offline churches', 'Credits shown live in the workspace'],
    shot: 'AI settings with provider dropdown',
    image: '/shots/ai-providers.png'
  }
]

export const FAQ: Array<[string, string]> = [
  [
    'Does it work without internet?',
    'Yes. Local transcription and the full Bible library run offline. Cloud transcription, AI credits and the workspace need a connection.'
  ],
  [
    'How accurate is detection?',
    'Direct references are near-perfect. Paraphrase detection depends on the threshold you set; most churches run at 70–80% and confirm mode.'
  ],
  [
    'Can I use it with ProPresenter?',
    'Yes, on Standard and above. AutoSermon writes what is on screen into text files ProPresenter watches, so verses and slides follow the service. For anything else, the browser output works as a source in OBS, vMix and Resolume.'
  ],
  [
    'What counts as an AI credit?',
    'Slide generation, AI notes, summaries and assistant queries. Verse detection never uses credits.'
  ],
  [
    'What happens when I hit my minutes?',
    'The app switches to local transcription automatically. Nothing stops mid-sermon.'
  ]
]

export const APP_VERSION = '1.0.0'

export interface Download {
  os: string
  meta: string
  req: string
  cta: string
  primary?: boolean
  /** What the system says the first time the app opens, and the way past it. */
  firstOpen?: string
}

export const DOWNLOADS: Download[] = [
  {
    os: 'macOS',
    meta: `v${APP_VERSION} · .dmg`,
    req: 'macOS 13 Ventura or later, on Apple silicon or Intel.',
    cta: 'Download for Mac',
    primary: true,
    firstOpen:
      'The first time, macOS says it cannot check the developer. Open System Settings → Privacy & Security and choose Open Anyway.'
  },
  {
    os: 'Windows',
    meta: `v${APP_VERSION} · .exe`,
    req: 'Windows 10 (64-bit) or later.',
    cta: 'Download for Windows',
    firstOpen: 'If Windows says it protected your PC, choose More info, then Run anyway.'
  },
  {
    os: 'Linux',
    meta: `v${APP_VERSION} · .AppImage`,
    req: 'Ubuntu 22.04+ or equivalent. Community supported.',
    cta: 'Download AppImage',
    firstOpen:
      'AppImages need FUSE 2, which Ubuntu 22.04 and later leave out: sudo apt install libfuse2t64 (libfuse2 on 22.04). Then allow the file to run as a program and open it.'
  }
]

export interface DocSection {
  h: string
  p: string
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

export const DOC_GROUPS: DocGroup[] = [
  {
    name: 'Getting started',
    items: [
      {
        id: 'quickstart',
        title: 'Quickstart',
        crumb: 'Getting started / Quickstart',
        lede: 'From download to a verse on screen in about four minutes.',
        sections: [
          {
            h: '1. Install and sign in',
            p: 'Download the app for your platform and sign in with your workspace account. The device appears under Devices in the workspace once it connects.'
          },
          {
            h: '2. Pick an audio input',
            p: 'Settings → Transcription. Any input the OS exposes works. For a soundboard, use a dedicated aux send so music does not get transcribed.'
          },
          {
            h: '3. Choose an output',
            p: 'Settings → Audience display. Add an output for each screen you have, or copy the web output link for a browser on any machine.',
            code: 'Web output: http://192.168.1.24:9876/display'
          },
          {
            h: '4. Go live',
            p: 'Open the Bible tab, press Start. Detected verses appear in the queue; in Auto mode the top match shows immediately.'
          }
        ]
      },
      {
        id: 'audio',
        title: 'Audio setup',
        crumb: 'Getting started / Audio setup',
        lede: 'Clean speech in means accurate detection out.',
        sections: [
          {
            h: 'Mic vs. board feed',
            p: 'A board feed with only the pulpit mic gives the best results. Room mics pick up music and congregation noise, which lowers paraphrase confidence.'
          },
          { h: 'Levels', p: 'Aim for the meter to peak around −12 dB. Clipping is worse than quiet.' }
        ]
      },
      {
        id: 'outputs',
        title: 'Outputs',
        crumb: 'Getting started / Outputs',
        lede: 'Displays, web, and ProPresenter.',
        sections: [
          {
            h: 'Second display',
            p: 'The audience window is fullscreen on the chosen display and follows the active theme.'
          },
          {
            h: 'ProPresenter',
            p: 'Standard and above. Enable the ProPresenter link in Settings → Integrations and point it at the machine running ProPresenter; verses arrive as stage-ready slides.'
          }
        ]
      }
    ]
  },
  {
    name: 'Detection',
    items: [
      {
        id: 'thresholds',
        title: 'Thresholds',
        crumb: 'Detection / Thresholds',
        lede: 'Two sliders control how eager the detector is.',
        sections: [
          {
            h: 'Paraphrase %',
            p: 'How close spoken words must be to a verse text. 70–80% suits most preaching styles. Lower catches more loose quotes and more false positives.'
          },
          {
            h: 'Threshold %',
            p: 'Minimum overall confidence before a verse enters the queue. Raise it in Auto mode; lower it in Confirm mode where a human checks each match.'
          }
        ]
      },
      {
        id: 'translations',
        title: 'Translations',
        crumb: 'Detection / Translations',
        lede: 'Set a default; override per service or per verse.',
        sections: [
          {
            h: 'Default translation',
            p: 'Settings → Bible & AI. This is what shows unless the pastor quotes a different translation closely enough for the detector to switch.'
          }
        ]
      }
    ]
  },
  {
    name: 'Workspace',
    items: [
      {
        id: 'devices',
        title: 'Devices & plans',
        crumb: 'Workspace / Devices & plans',
        lede: 'Each plan includes a number of concurrent desktop sign-ins.',
        sections: [
          {
            h: 'Device limits',
            p: 'Free: 1, Standard: 2, Pro: 3. Sign out a device from the workspace to free a slot.'
          },
          {
            h: 'Credits and minutes',
            p: 'AI credits reset weekly on Free and monthly on paid plans. Cloud transcription minutes are lifetime on Free and monthly on paid plans.'
          }
        ]
      }
    ]
  }
]

export const ALL_DOCS: Doc[] = DOC_GROUPS.flatMap((g) => g.items)

export interface Release {
  v: string
  date: string
  title: string
  items: Array<{ kind: 'NEW' | 'FIX' | 'CHANGE'; text: string }>
}

/*
 * Nothing has shipped yet.
 *
 * This held four invented releases — versions 1.9.4 through 2.0.16, dated
 * into 2026, describing features and a "SmartVerses is now AutoSermon"
 * rename that never happened. A changelog is a public record of what a
 * church received; filling it with fiction is the one thing it must never do.
 * The first real entry goes here when there is a first real release.
 */
export const RELEASES: Release[] = [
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
      { kind: 'NEW', text: 'Updates itself: a new version shows in the header, with what is new and one click to install it.' }
    ]
  }
]

export const CONTACTS: Array<{ k: string; v: string }> = [
  { k: 'Support', v: CONTACT_EMAIL },
  { k: 'Partnerships', v: CONTACT_EMAIL },
  { k: 'Community', v: 'discord.gg/autosermon' }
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
