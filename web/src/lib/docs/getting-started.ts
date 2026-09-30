import type { DocGroup } from '../content'

export const GETTING_STARTED: DocGroup = {
  name: 'Getting started',
  items: [
    {
      id: 'install',
      title: 'Install AutoSermon',
      crumb: 'Getting started / Install AutoSermon',
      lede: 'Download AutoSermon for Windows, Mac or Linux, open it for the first time, and keep it up to date.',
      sections: [
        {
          h: 'What you need',
          p: 'Download from autosermon.app/download. AutoSermon is free on one computer, with no card needed.',
          list: [
            'Windows 10 (64-bit) or later.',
            'macOS 13 Ventura or later, on Apple silicon or Intel. The default speech model needs macOS 14 on Apple silicon or macOS 15 on Intel; on an older Mac, AutoSermon installs a Whisper model instead, and its engine comes from Homebrew (brew install whisper.cpp).',
            'Linux: Ubuntu 22.04 or later, or an equivalent distribution.',
            'Transcription runs on the computer. The default speech model needs at least 6 GB of memory and four processor cores; on a smaller computer, AutoSermon installs a lighter model.'
          ],
          code: 'https://autosermon.app/download'
        },
        {
          h: 'Windows',
          steps: [
            'Download the installer (.exe) and open it.',
            'If Windows says it protected your PC, choose More info, then Run anyway.',
            'Follow the installer. You can change the install folder. It adds AutoSermon to the Start menu and the desktop.',
            'Open AutoSermon. Setup starts on its own the first time.'
          ]
        },
        {
          h: 'Mac',
          p: 'The Mac build is signed and notarized by Apple. There are two downloads, one per chip.',
          steps: [
            'Choose Download for Apple silicon or Download for Intel Mac. To check which you have, open the Apple menu → About This Mac: a chip named Apple M1, M2 and so on is Apple silicon.',
            'Open the .dmg and drag AutoSermon into Applications.',
            'Open AutoSermon from Applications. macOS asks whether to open an app downloaded from the internet; choose Open.',
            'Allow the microphone when macOS asks. If macOS asks to find devices on your local network, allow it when you want to show the output or control the timer from other devices.'
          ]
        },
        {
          h: 'Linux',
          p: 'AutoSermon for Linux is an AppImage: one file that runs without installing. AppImages need FUSE 2, which Ubuntu 22.04 and later leave out.',
          steps: [
            'Install FUSE 2: libfuse2t64 on Ubuntu 24.04 and later, libfuse2 on Ubuntu 22.04.',
            'Allow the file to run: in the file manager, open its Properties and turn on Allow executing file as program, or use chmod.',
            'Double-click the AppImage to open it.'
          ],
          code: 'sudo apt install libfuse2t64    # Ubuntu 24.04 and later\nsudo apt install libfuse2       # Ubuntu 22.04\nchmod +x AutoSermon-*.AppImage'
        },
        {
          h: 'Updates',
          p: 'AutoSermon checks for a new version a few seconds after it opens. Nothing downloads until you ask.',
          steps: [
            'When a new version is out, Update available appears in the header. Click it to read what changed.',
            'Choose Update and restart. The download progress shows in the dialog.',
            'AutoSermon closes and reopens on the new version.'
          ],
          list: [
            'To check by hand: Settings → Version → Check now, or Help → Check for Updates… (on a Mac, AutoSermon → Check for Updates…).',
            'Settings → Version offers the same update on every platform: Download, then Install and restart once it has downloaded. Release notes opens what changed.',
            'On Linux the update replaces the AppImage file itself, so keep it in a folder you can write to, such as your home folder.'
          ],
          note: 'Updating restarts the app, which stops transcription and blanks the screens. During a service, choose Later.'
        }
      ]
    },
    {
      id: 'first-run',
      title: 'First-run setup',
      crumb: 'Getting started / First-run setup',
      lede: 'Work through the setup window that opens the first time AutoSermon starts: account, Bible, output screen, permissions and theme.',
      sections: [
        {
          h: 'The steps',
          p: 'Each choice saves as you make it, and all of it can be changed later in Settings. The dots at the top jump between steps; Skip setup closes the window.',
          list: [
            'Welcome: press Get started.',
            'Account: sign in, or Continue without account.',
            'Plan: shown only when you are signed in.',
            'Bible: the translation for detected verses, and the sermon language.',
            'Display: the screen the congregation sees.',
            'Permissions: microphone, camera and network.',
            'Theme: the look new service items start with. Change it later in Settings → Themes.',
            'Ready: a summary of your choices, then Open AutoSermon.'
          ]
        },
        {
          h: 'Account',
          p: 'Optional. Everything that runs on the computer works without an account.',
          list: [
            'Sign in: enter your email and password, then Sign in. Leave the password empty to get a six-digit code by email instead. Forgot? emails a reset code.',
            'Continue with Google, Create account and Use a browser instead finish in your browser. The app shows a code; approve it on the Connect a device page and the app signs in within a few seconds.',
            'Continue without account moves on without signing in.'
          ],
          note: 'If every device your plan covers is already signed in, sign-in is refused with a message saying so. See Accounts, plans and devices.'
        },
        {
          h: 'Plan',
          p: 'Once you are signed in, this step lists Free, Standard and Pro with the price of each and what it adds, and marks your current plan.',
          list: [
            'Choosing a paid plan opens checkout in your browser. The app picks up the new plan once payment completes.',
            'Continue on Free keeps the free plan.',
            'View plan details opens Plan & billing in your workspace.'
          ]
        },
        {
          h: 'Bible and language',
          p: 'Pick the translation detected verses appear in. KJV is installed with the app; a translation marked with a download arrow is downloaded when you pick it. Sermon language sets the language transcription listens for; the default speech model is English only (see Audio setup).'
        },
        {
          h: 'Display',
          p: 'Choose where the output goes. Each connected screen is listed with its resolution; the one marked This screen is the one AutoSermon is on.',
          list: [
            'A screen: the output fills it when you turn the output on.',
            'Web display: the output in a browser on another device on your network. Choosing it starts the web display. It needs Standard or above; on another plan the row names the plan and cannot be chosen.',
            'Not now: the output opens in a movable window you place yourself. Choose this on a computer with only one screen, such as a laptop, so turning the output on does not cover AutoSermon. Pick a screen later in Settings → Outputs.'
          ]
        },
        {
          h: 'Permissions',
          p: 'Allow asks the system for access. The microphone is needed for transcription and verse detection, the camera for video recording. Network cannot be requested; Check reads its state again.',
          note: 'Denied by mistake? Allow AutoSermon in the system’s privacy settings, then check again in Settings → Permissions.'
        },
        {
          h: 'Theme and finishing',
          p: 'Default theme sets the look new service items start with; change it later in Settings → Themes. Open AutoSermon on the last step closes setup and starts a short tour of the main screen.',
          list: [
            'Skip setup, or Esc, closes setup without the tour.',
            'Run setup again and Interactive tour are in the account menu, the round button at the right of the header, and in Settings → Version.'
          ]
        }
      ]
    },
    {
      id: 'quickstart',
      title: 'Quickstart',
      crumb: 'Getting started / Quickstart',
      lede: 'Go from a fresh install to a verse on the screen and a song followed line by line.',
      sections: [
        {
          h: '1. Install and run setup',
          steps: [
            'Install AutoSermon and open it.',
            'In setup, pick your Bible translation, choose the screen the congregation sees under Display, and Allow the microphone. With only one screen, such as a laptop on its own, choose Not now: the output then opens in a movable window.',
            'Finish with Open AutoSermon.'
          ]
        },
        {
          h: '2. Check the microphone',
          p: 'Transcription runs on this computer with a speech model. When setup is finished, AutoSermon downloads the right one for this computer and sermon language, and the Live transcription panel shows its progress. It can be over 1 GB, so allow a few minutes. Settings is in the account menu at the right of the header, or press Ctrl+, (⌘, on a Mac).',
          steps: [
            'Open Settings → Transcription. On the Microphone tab, choose your input, press Test and speak. The Input level bar should move. Press Stop test.'
          ],
          note: 'If the download fails, press Retry in the Live transcription panel or in Settings → Transcription.'
        },
        {
          h: '3. Put a verse on the screen',
          steps: [
            'Open Bible in the header.',
            'Click Output off in the header. It changes to Output on and the output screen opens.',
            'In the Live transcription panel on the right, press Start (Shift+T). If the speech model is still downloading, transcription starts when it finishes.',
            'Say a reference out loud, such as “John 3:16”.',
            'The verse appears in the Detected panel on the left. Click it to send it to the screen. The Program panel shows what the congregation sees.',
            'To send detected verses without clicking, turn on Auto live at the top of the Detected panel.'
          ]
        },
        {
          h: '4. Follow a song',
          p: 'Songs are followed by Auto in the header, which runs the order of service loaded in Timer. A new install has a playlist, Sample Service, holding Amazing Grace and a Sample Sermon, and an order of service, Sunday morning. Its Worship & Praise item follows the songs, and its Sermon item turns the Sample Sermon\'s slides as their notes are preached.',
          steps: [
            'Click Auto in the header and choose Start — Sunday morning. This starts transcription and turns on Auto live.',
            'Click Auto again. It now shows the item the service is on; choose Worship & Praise.',
            'Sing or play the first line of Amazing Grace. Its slide goes up, and the slides move on as the lines are sung.'
          ],
          note: 'Only songs in the item’s playlist are followed. To follow your own, add them to a playlist on the Presentation screen with + Add content: New song opens Quick import set up for a song, and labels such as [Chorus] or Verse 2: in the pasted words become its sections; Song files… imports song files. Then choose that playlist under Songs when you edit the Timer item.'
        },
        {
          h: '5. Stop',
          steps: [
            'Click Auto and choose Stop running the service.',
            'Press Stop in the Live transcription panel.',
            'Click Output on to turn the screens off.'
          ]
        }
      ]
    },
    {
      id: 'audio',
      title: 'Audio setup',
      crumb: 'Getting started / Audio setup',
      lede: 'Choose and set up the input AutoSermon listens to, so transcription, verse detection and song following hear clearly.',
      sections: [
        {
          h: 'Choose the input',
          steps: [
            'Open Settings → Transcription → Microphone.',
            'Pick the input under Microphone. Default system microphone uses whatever the computer is set to use.',
            'If the list shows no names, press Test once and allow access. The names then appear.'
          ]
        },
        {
          h: 'Sound desk feed or room mic',
          p: 'A feed from the sound desk gives the cleanest speech: an aux send into a USB audio interface, or the desk’s own USB output. A microphone in the room also hears the congregation, the speakers and the echo, and misses more words.',
          list: [
            'Include the pulpit and any reader or lectern mics, so references and readings are heard.',
            'Include the worship leader and choir mics if you want songs followed. Songs are followed by their words, so a send with the vocals above the band works better than the full mix.'
          ]
        },
        {
          h: 'Set the level',
          p: 'Set the level at the desk or the audio interface. AutoSermon has no gain control of its own.',
          steps: [
            'On the Microphone tab, press Test.',
            'Have someone speak at preaching volume. The Input level bar should move clearly with each phrase and fall back between phrases.',
            'If it barely moves, raise the send or the interface gain. If it stays near full, lower it: distorted audio loses words.',
            'Press Stop test.'
          ]
        },
        {
          h: 'Noise reduction and choirs',
          p: 'Noise reduction filters out steady background noise, but it can cut held notes. Leave it off when there is singing, and always for choirs. It is off by default.',
          list: [
            'Settings → Transcription → Microphone → Noise reduction.',
            'Or ··· in the Live transcription panel → Noise reduction.'
          ]
        },
        {
          h: 'What else affects accuracy',
          list: [
            'Recognition language, on the Transcription tab of Settings → Transcription. The default model, NVIDIA Nemotron + Parakeet, transcribes English only. For a language chosen in setup, AutoSermon installs Small or Base itself; after changing the language later, install Small or Base, and a model is selected when it installs.',
            'A model that keeps up. Check speed times a Small or Base model and says whether it runs comfortably on this computer. A model that falls behind drops audio.',
            'Other work on the computer. Streaming or video software running at the same time can slow transcription down.',
            'Sample rate. Match the rate your audio interface runs at; 48 kHz, the default, suits most USB interfaces.'
          ]
        },
        {
          h: 'If nothing is heard',
          list: [
            'A red banner in the Live transcription panel means microphone access was refused. Press Request access, or allow AutoSermon in the system’s privacy settings, then check Settings → Permissions.',
            'On Windows, check that Settings → Privacy & security → Microphone lets desktop apps use the microphone.',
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
          p: 'AutoSermon works on one computer without an account: transcription, verse detection, songs, slides, output to connected screens, the timer and recording all run locally. AI features need an AI provider: sign in for AutoSermon Cloud, or add your own in Settings → AI providers. Until then each AI feature says so, with Set up AI provider. Signed out, Free plan limits apply.'
        },
        {
          h: 'Sign in and out',
          list: [
            'Sign in inside the app with your email and password, or leave the password empty for a code sent by email. The form is the Account step of first-run setup, and the Sign in card on Settings → Account; Sign in in the account menu, the round button at the right of the header, takes you there.',
            'Continue with Google and Use a browser instead finish in your browser: the app shows a code, you approve it there, and the app signs in within a few seconds.',
            'New accounts are made in the browser: Create account in setup, or autosermon.app/sign-up.',
            'Sign out is in the account menu and on Settings → Account.'
          ],
          note: 'Signing out keeps this computer’s device seat. To free the seat, sign the computer out from the workspace.'
        },
        {
          h: 'Plans and devices',
          p: 'Each plan covers a number of computers signed in at the same time. Signing in again on the same computer uses the seat it already has.',
          list: [
            'Free: 1 device.',
            'Standard: 2 devices, $14 a month.',
            'Pro: 3 devices, $30 a month.',
            'More than 3 devices, or several sites: Scale, by arrangement. Write to hello@autosermon.app.'
          ]
        },
        {
          h: 'When every seat is taken',
          p: 'The next computer to sign in is refused, with a message naming your plan’s device limit. Settings → Account shows the same warning under Devices, with Manage devices.',
          steps: [
            'Open the workspace Overview. Settings → Account → Manage devices takes you there.',
            'Under Devices, press Sign out beside a computer you no longer use. Its seat is free at once, and that computer is signed out the next time it checks in.',
            'Sign in on the new computer.'
          ],
          note: 'After a downgrade, computers already signed in keep working; only new sign-ins are refused.'
        },
        {
          h: 'Device names',
          p: 'Each computer signs in under its own name, taken from the computer, so the workspace lists it as, say, DESKTOP 4F3K2L1 or Jethros MacBook Pro. The same name shows on the network pages.',
          steps: [
            'Open Settings → Account → This device.',
            'Type a new Name, such as Sound desk, and press Enter.',
            'When signed in, the workspace shows the new name at once. If the workspace cannot be reached, it shows it after the next sign-in.'
          ]
        },
        {
          h: 'What paid plans unlock',
          p: 'A locked control names the plan it needs, with a button to upgrade.',
          list: [
            'Standard and above: Web output and ProPresenter output.',
            'Pro: Service summary export (Transcript history → Export) and 4K slide image export, which saves slide images at twice the size.',
            'AI features — AI notes, the AI slide builder, Online Bible search, the assistant and the schedule importer (Timer → Load schedule → From image (AI)) — work on every plan, on AutoSermon Cloud’s AI credits or with your own AI provider. None of them names a plan.'
          ]
        },
        {
          h: 'AutoSermon Cloud and AI providers',
          p: 'AutoSermon Cloud runs the AI features on your plan’s AI credits, with no key of your own. Sign in and it is ready: Settings → AI providers shows it with the credits left, and Settings → Account shows them too.',
          list: [
            'Credits: 200 a week on Free, 15,000 a month on Standard, 40,000 a month on Pro. A credit is 1,000 tokens sent or 250 written back; every request costs at least one.',
            'Which provider answers: the Default provider in Settings → AI providers. With none set, your own connected provider comes first, and AutoSermon Cloud only when you have none. Your own key uses no credits.',
            'When the credits run out, AI features on AutoSermon Cloud stop until the next week or month. Add your own key, or upgrade, to carry on.',
            'Sermon recap slides on AutoSermon Cloud need Pro. With your own key they work on any plan.',
            'Signed out, AutoSermon Cloud is not available; add your own key instead.',
            'Cloud transcription is coming soon. Transcription runs on the computer.'
          ]
        },
        {
          h: 'The workspace',
          p: 'Your plan, billing and devices are managed in the browser. Settings → Account → Plans and billing (See plans or Manage) opens it.',
          list: [
            'Overview: your plan, the AI credits left and the devices signed in, each with Sign out.',
            'Plan & billing: status and renewal date. Choose or Change a plan, billed monthly or yearly (10% less per month). Manage opens billing, where you update the card, see invoices or cancel.',
            'Download app: the installers, and Enter a code to approve a sign-in by hand.',
            'After a plan change, press Refresh on Settings → Account if the app still shows the old plan.',
            'A lapsed subscription falls back to Free limits. Your library stays, and nothing already on screen is interrupted.'
          ],
          code: 'https://autosermon.app/workspace'
        }
      ]
    }
  ]
}
