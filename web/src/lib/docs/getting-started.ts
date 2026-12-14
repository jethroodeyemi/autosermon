import type { DocGroup } from '../content'

export const GETTING_STARTED: DocGroup = {
  name: 'Getting started',
  items: [
    {
      id: 'install',
      title: 'Install AutoSermon',
      crumb: 'Getting started / Install AutoSermon',
      lede: 'Download AutoSermon for Windows, Mac or Linux, and install new versions.',
      sections: [
        {
          h: 'What you need',
          p: 'Download from autosermon.app/download.',
          list: [
            'Windows 10 (64-bit) or later.',
            'macOS 13 Ventura or later, on Apple silicon or Intel. The default speech model needs macOS 14 on Apple silicon, or macOS 15 on Intel.',
            'Linux: Ubuntu 22.04 or later, or another 64-bit distribution.',
            'For the default speech model: at least 6 GB of memory and four processor cores. On a smaller computer, use the model marked Recommended in Settings → Transcription.'
          ],
          code: 'https://autosermon.app/download'
        },
        {
          h: 'Windows',
          steps: [
            'Download the installer (.exe) and open it.',
            'If Windows says it protected your PC, choose More info, then Run anyway.',
            'Follow the installer. AutoSermon is added to the Start menu and the desktop.',
            'Open AutoSermon. Setup starts the first time.'
          ],
          note: 'AutoSermon is also in the Microsoft Store.'
        },
        {
          h: 'Mac',
          steps: [
            'Choose Download for Apple silicon or Download for Intel Mac. To check which you have, open Apple menu → About This Mac: a chip named Apple M1, M2 and so on is Apple silicon.',
            'Open the .dmg and drag AutoSermon into Applications.',
            'Open AutoSermon from Applications. When macOS asks about an app downloaded from the internet, choose Open.',
            'Allow the microphone when asked. Allow local network access too if other devices will show the output or control the timer.'
          ],
          note: 'On macOS 13, or macOS 14 on Intel, transcription uses Base or Small. Install their speech engine with Homebrew, then press Locate engine in Settings → Transcription (see Speech models).',
          code: 'brew install whisper.cpp'
        },
        {
          h: 'Linux',
          p: 'AutoSermon for Linux is an AppImage: one file that runs without installing. It needs FUSE 2.',
          steps: [
            'Install FUSE 2: libfuse2t64 on Ubuntu 24.04 and later, libfuse2 on Ubuntu 22.04.',
            'Keep the AppImage in a folder you can write to, such as your home folder.',
            'Make the file executable: in its Properties, turn on Allow executing file as program, or use chmod.',
            'Double-click the AppImage to open it.'
          ],
          code: 'sudo apt install libfuse2t64    # Ubuntu 24.04 and later\nsudo apt install libfuse2       # Ubuntu 22.04\nchmod +x AutoSermon-*.AppImage'
        },
        {
          h: 'Updates',
          p: 'When a new version is out, What’s new opens a few seconds after AutoSermon starts, and the header shows Update available. It does not open while the screens are on or transcription is running.',
          steps: [
            'Read what changed in What’s new. To open it again, click Update available.',
            'Choose Update and restart, or Later. AutoSermon closes and reopens on the new version.'
          ],
          list: [
            'To check now: Help → Check for Updates… (on a Mac, AutoSermon → Check for Updates…), or Settings → Version → Check now.',
            'In Settings → Version, Update status offers Download, then Install and restart. Release notes shows what changed.',
            'If the button reads Download on a Mac, it opens the new version in your browser. Quit AutoSermon, open the download and drag AutoSermon into Applications.',
            'A Microsoft Store copy is updated by the Store.'
          ],
          note: 'Updating restarts the app, which stops transcription and blanks the screens. During a service, choose Later.'
        }
      ]
    },
    {
      id: 'first-run',
      title: 'First-run setup',
      crumb: 'Getting started / First-run setup',
      lede: 'The setup window that opens the first time AutoSermon starts: account, Bible, output screen, permissions and theme.',
      sections: [
        {
          h: 'The steps',
          p: 'Welcome, Account, Plan (when you are signed in), Bible, Output, Permissions, Theme and Ready. Each choice is saved as you make it and can be changed later in Settings. The dots at the top jump between steps, and Back returns to the one before.'
        },
        {
          h: 'Account',
          p: 'Optional. Needed for a paid plan and for AutoSermon Cloud.',
          list: [
            'Sign in: enter your email and password, then press Sign in. Leave the password empty to get a six-digit code by email. Forgot? emails a reset code.',
            'Continue with Google, Create account and Use a browser instead finish in your browser: approve the code the app shows.',
            'Continue without account goes to the next step.'
          ],
          note: 'If every device on your plan is already signed in, sign-in is refused. See Accounts, plans and devices.'
        },
        {
          h: 'Plan',
          p: 'The plans on offer, with their prices. Your plan is marked current.',
          list: [
            'Click a paid plan to subscribe in your browser. AutoSermon shows the new plan once payment completes.',
            'Continue on Free keeps the free plan.',
            'View plan details opens Plan & billing in your workspace.',
            'Contact us about Scale, for more devices than a plan covers, opens an email to us.'
          ]
        },
        {
          h: 'Bible',
          p: 'Pick the translation detected verses appear in. A translation marked ↓ downloads when you pick it. Sermon language sets the language transcription listens for; the default speech model hears English only (see Speech models).'
        },
        {
          h: 'Output',
          p: 'Choose the screen the congregation sees. This screen marks the one AutoSermon is on.',
          list: [
            'A screen: the output fills it when you turn Audience on.',
            'Web display: the output in a browser on another device on your network. Standard and above.',
            'Not now: the output opens in a movable window. Choose this on a computer with one screen, such as a laptop. Pick a screen later in Settings → Outputs.'
          ]
        },
        {
          h: 'Permissions',
          p: 'Allow asks the system for access: the microphone for transcription and verse detection, the camera for video recording. Network cannot be requested; Check reads its state again.',
          note: 'Denied by mistake? Allow AutoSermon in the system’s privacy settings, then check Settings → Permissions.'
        },
        {
          h: 'Theme and finishing',
          p: 'Default theme sets the look new service items start with; change it later in Settings → Themes. Ready lists your choices. Open AutoSermon closes setup and starts a short tour of the main screen.',
          list: [
            'Skip setup, or Esc, closes setup without the tour.',
            'Run setup again and Interactive tour are in the account menu (the round button at the right of the header). Settings → Version has them too, as Setup → Open and Tour → Start.'
          ]
        }
      ]
    },
    {
      id: 'quickstart',
      title: 'Quickstart',
      crumb: 'Getting started / Quickstart',
      lede: 'From a fresh install to a verse on the screen and a song followed line by line.',
      sections: [
        {
          h: '1. Install and run setup',
          steps: [
            'Install AutoSermon and open it.',
            'In setup, pick your Bible translation, choose the screen the congregation sees under Output, and Allow the microphone. With only one screen, such as a laptop, choose Not now: the output opens in a movable window.',
            'Finish with Open AutoSermon.'
          ]
        },
        {
          h: '2. Check the microphone',
          p: 'The first time, the Live transcription panel shows Setting up transcription and a percentage until the speech model is ready. If you press Start before then, transcription starts when it is ready.',
          steps: [
            'Open Settings from the account menu at the right of the header, or press Ctrl+, (⌘, on a Mac).',
            'Open Transcription, then the Microphone tab. Choose your input, press Test and speak. The Input level bar should move.',
            'Press Stop test.'
          ],
          note: 'If setup fails, press Retry in the Live transcription panel, or Transcription settings to choose another model.'
        },
        {
          h: '3. Put a verse on the screen',
          steps: [
            'Open Bible in the header.',
            'If Audience in the header is not filled in, click it. The output screen opens. With a second monitor connected, the screens are already on as AutoSermon opens.',
            'In the Live transcription panel at the bottom left, press Start (Shift+T).',
            'Say a reference out loud, such as “John 3:16”.',
            'The verse appears in the Detected panel on the left. Click it to send it to the screen. The Program panel shows what the congregation sees.',
            'To send detected verses without clicking, turn on Auto live at the top of the Detected panel.'
          ]
        },
        {
          h: '4. Follow a song',
          p: 'Auto in the header runs the order of service loaded in Timer, and follows its songs. A new install has an order of service, Sunday morning, and a playlist, Sample Service, with Amazing Grace and a Sample Sermon. Sunday morning’s Worship & Praise item sings from Sample Service.',
          steps: [
            'Click Auto in the header and choose Start — Sunday morning. This starts transcription and turns on Auto live.',
            'Click Auto again. It now shows the item the service is on; choose Worship & Praise.',
            'Sing or play the first line of Amazing Grace. Its slide goes up, and the slides move on as the lines are sung.'
          ],
          note: 'Only songs in the item’s playlist are followed. To follow your own, add them to a playlist on the Presentation screen with + Add content → New song or Song files…, then choose that playlist under Songs when you edit the Timer item.'
        },
        {
          h: '5. Stop',
          steps: [
            'Click Auto and choose Stop running the service.',
            'Press Stop in the Live transcription panel.',
            'Click Audience, and Stage if it is on, to turn the screens off.'
          ]
        }
      ]
    },
    {
      id: 'audio',
      title: 'Audio setup',
      crumb: 'Getting started / Audio setup',
      lede: 'Choose the input AutoSermon listens to, and set its level.',
      sections: [
        {
          h: 'Choose the input',
          steps: [
            'Open Settings → Transcription → Microphone.',
            'Pick the input under Microphone. Default system microphone uses the computer’s default.',
            'If the list shows no names, press Test once and allow access.'
          ]
        },
        {
          h: 'Sound desk feed or room mic',
          p: 'A feed from the sound desk gives the cleanest speech: an aux send into a USB audio interface, or the desk’s own USB output. A room microphone also picks up the congregation, the speakers and the echo, and misses more words.',
          list: [
            'Include the pulpit and any reader or lectern mics, so references and readings are heard.',
            'To follow songs, include the worship leader and choir mics. A send with the vocals above the band works better than the full mix.'
          ]
        },
        {
          h: 'Set the level',
          p: 'Set the level at the desk or the audio interface. AutoSermon has no gain control.',
          steps: [
            'On the Microphone tab, press Test.',
            'Have someone speak at preaching volume. The Input level bar should move with each phrase and fall back between them.',
            'If it barely moves, raise the send or the interface gain. If it stays near full, lower it: distorted audio loses words.',
            'Press Stop test.'
          ]
        },
        {
          h: 'Noise reduction and choirs',
          p: 'Noise reduction filters steady background noise but can cut held notes. It is off by default. Leave it off when there is singing, and always for choirs.',
          list: [
            'Settings → Transcription → Microphone → Noise reduction.',
            'Or ··· in the Live transcription panel → Noise reduction.'
          ]
        },
        {
          h: 'What else affects accuracy',
          list: [
            'Recognition language, on the Transcription tab of Settings → Transcription. The default model, NVIDIA Nemotron + Parakeet, hears English only. For another language, install Small or Base; the page says which.',
            'Speed. Check speed says whether Small or Base keeps up on this computer. A model that falls behind loses words.',
            'Other programs. Streaming or video software running at the same time can slow transcription.',
            'Sample rate. Match your audio interface; the default, 48 kHz, suits most USB interfaces.'
          ]
        },
        {
          h: 'If nothing is heard',
          list: [
            'A red banner in the Live transcription panel means microphone access was refused. Press Request access, or allow AutoSermon in the system’s privacy settings, then press Permissions.',
            'On Windows, check that Settings → Privacy & security → Microphone lets desktop apps use the microphone.',
            'If the microphone is unplugged or in use, the banner offers Choose microphone.',
            'If the level bar moves in Test but no transcript appears, check Settings → Transcription for a model that is installed and selected.'
          ]
        }
      ]
    },
    {
      id: 'account',
      title: 'Accounts, plans and devices',
      crumb: 'Getting started / Accounts, plans and devices',
      lede: 'Sign in, see how many computers your plan covers, free a device seat, and manage your plan and billing.',
      sections: [
        {
          h: 'Without an account',
          p: 'AutoSermon works on one computer without an account, with Free plan limits. AI features need an AI provider: sign in for AutoSermon Cloud, or add your own in Settings → AI providers.'
        },
        {
          h: 'Sign in and out',
          list: [
            'Sign in on Settings → Account, or with Sign in in the account menu, using your email and password. Leave the password empty for a code by email.',
            'Continue with Google and Use a browser instead finish in your browser: approve the code the app shows.',
            'To make an account, choose the Create account tab, or go to autosermon.app/sign-up.',
            'Sign out is in the account menu and at the top of Settings → Account.'
          ],
          note: 'Signing out keeps this computer’s device seat. To free the seat, sign the computer out from the workspace.'
        },
        {
          h: 'Plans and devices',
          p: 'Each plan covers a number of computers signed in at once. Signing in again on the same computer reuses its seat. Settings → Account lists the plans, with yours marked current.',
          list: [
            'How many computers each plan covers, and its price, is on autosermon.app/pricing.',
            'More computers than a plan covers, or several sites: Scale, by arrangement. Write to hello@autosermon.app.'
          ]
        },
        {
          h: 'When every seat is taken',
          p: 'The next computer to sign in is refused, and Settings → Account shows a warning under Devices.',
          steps: [
            'Press Manage devices beside the warning to open the workspace Overview.',
            'Under Devices, press Sign out beside a computer you no longer use. Its seat is free at once.',
            'Sign in on the new computer.'
          ],
          note: 'After a downgrade, computers already signed in keep working; only new sign-ins are refused.'
        },
        {
          h: 'This device',
          p: 'Settings → Account → This device.',
          list: [
            'Name: the name this computer signs in under, shown in the workspace and on network pages. Type a new one, such as Sound desk, and press Enter.',
            'Device ID: this computer’s ID. Copy puts it on the clipboard.',
            'Anonymous check-in: once a day, tells us this copy is in use. The privacy notice lists what it sends. On by default.',
            'Error reports: after an error, sends the error message, where in the app it happened, the version and the operating system, so we can fix it. Off by default.'
          ]
        },
        {
          h: 'What paid plans unlock',
          p: 'A locked control names the plan it needs.',
          list: [
            'Standard and above: Web output and ProPresenter output.',
            'Pro: Service summary export (Transcript history → Export) and 4K slide image export.',
            'AI features work on every plan, with AutoSermon Cloud’s AI credits or your own AI provider: AI notes, the AI slide builder, Online Bible search, the assistant and Timer → Load schedule → From image (AI).'
          ]
        },
        {
          h: 'AutoSermon Cloud and AI providers',
          p: 'AutoSermon Cloud runs the AI features on your plan’s AI credits, with no key of your own. It needs you to be signed in. Settings → AI providers and Settings → Account show the credits left.',
          list: [
            'Credits: every plan includes some each week or month, listed on autosermon.app/pricing. A credit is 1,000 tokens sent or 250 written back; every request costs at least one.',
            'The Default provider in Settings → AI providers answers. Set to First connected, your own provider comes first, and AutoSermon Cloud only when you have none. Your own key uses no credits.',
            'When the credits run out, AI on AutoSermon Cloud stops until the next week or month. Add your own key, or upgrade.',
            'Recap slides on AutoSermon Cloud need Pro. With your own key they work on any plan.'
          ]
        },
        {
          h: 'The workspace',
          p: 'Your plan, billing and devices are managed in the browser. Settings → Account → Plans and billing (See plans, or Manage on a paid plan) opens it.',
          list: [
            'Overview: your plan, the AI credits left and the devices signed in, each with Sign out.',
            'Plan & billing: status and renewal date. Choose or Change a plan, billed monthly or yearly (yearly costs less per month). Manage opens billing, to update the card, see invoices or cancel.',
            'Download app: the installers, and Enter code to approve a sign-in by hand.',
            'After a plan change, press Refresh on Settings → Account if the app still shows the old plan.',
            'A lapsed subscription falls back to Free limits. Your library stays.'
          ],
          code: 'https://autosermon.app/workspace'
        }
      ]
    }
  ]
}
