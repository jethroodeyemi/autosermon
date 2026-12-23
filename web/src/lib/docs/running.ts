import type { DocGroup } from '../content'

export const RUNNING: DocGroup = {
  name: 'Running a service',
  items: [
    /* ------------------------------------------------------------ order of service */
    {
      id: 'order-of-service',
      title: 'Schedule and timers',
      crumb: 'Running a service / Schedule and timers',
      lede: 'Build the order of service on the Schedule screen, choose the timer it runs on, and let AutoSermon follow it.',
      sections: [
        {
          h: 'Schedules',
          p: 'A schedule is the order of a service, made of sessions: Welcome, Worship, Sermon. Open Schedule in the header to make one. The screen holds one schedule at a time. Its name is beside the Schedule title; click it to rename it.',
          list: [
            'Schedules ▾ lists your saved schedules: pick one to load it. New schedule… starts an empty one.',
            'Timer ▾ is the timer its sessions run on, or None (see Timers).',
            'Schedules ▾ → Save as template… saves a copy under a new name; the current schedule stays loaded.',
            'Schedules ▾ → Export… saves the loaded schedule as a schedule file (.assched), for From file… on another computer.',
            'Schedules ▾ → Manage schedules… lists every saved schedule, with Load and × (delete).'
          ],
          note: 'A deleted schedule goes to Settings → Recovery, where Restore brings it back. Deleting the loaded schedule leaves none loaded.'
        },
        {
          h: 'Getting a schedule in',
          p: 'The first three are on the Schedules ▾ menu.',
          list: [
            'From file… loads a schedule file (.assched), or the schedule in a service file (.assvc).',
            'From image (AI) reads a photo or screenshot of a printed run sheet and shows the sessions it found. Name the schedule and add it, and it is loaded beside the ones you have. It needs an AI provider.',
            'From network… loads the schedule another AutoSermon computer on your network has, as a new schedule.',
            'File → Import… with a run sheet (Word, PDF or text) makes a schedule for each service on the sheet. Import the song sheets in the same pick and each service gets its own playlist, linked to the sessions that sing from it.'
          ],
          note: 'From network… needs the other computer’s local server running, with this computer’s IP address under Settings → Network → Network sync → Peers there. If it is missing, the message names the address to add.'
        },
        {
          h: 'Adding sessions',
          steps: [
            'Press + Add session.',
            'Name it under Session, for example Praise & Worship.',
            'Check the Type. Automatic works it out from the name and what is linked; choose one if it is wrong.',
            'Set a Start time if it has one. Left empty, the session follows the one before.',
            'Set the Duration in minutes.',
            'If you want, add the Minister and Notes.',
            'Under Presentation or playlist, choose what the session uses: a playlist, or one presentation such as a song or the sermon slides. Type in the list to find one.',
            'Press Add session, or Ctrl+Enter (⌘Enter on a Mac).'
          ],
          list: [
            'While Auto runs, a session follows what is linked to it, songs as they are sung and everything else as it is spoken; with nothing linked it puts no slide up. To have it use the songs of the rest of the service, turn on Follow songs outside the session in Settings → Bible & AI → General.',
            'Auto live, in the same dialog, sets what may go on screen by itself during this session: Use the setting (the linked slides, with what Settings → Bible & AI allows), Nothing, or your pick of Slides, Verses, Points, Applications, Quotes and Summaries. Slides are those of the linked presentation or playlist; without them, you put the slides up yourself. A row with its own choice shows a tag: Nothing auto, or Auto and the number chosen.',
            'Each row has Start, Edit and ×. Right-click a row for Start, Edit, Duplicate, Move up, Move down and Delete.',
            'Drag rows to reorder them, or select one and press Alt+↑ or Alt+↓ (⌥↑ or ⌥↓ on Mac). Enter starts the selected row.',
            'Click the minister cell to type a name in place.',
            'Trigger sends a slide live when the session starts: choose its Presentation, then the Slide. What is linked to the session is at the top of the list. Once fired, the ◈ trigger tag dims; Reset triggers arms them all again.'
          ]
        },
        {
          h: 'Session types',
          p: 'The Type sets what the app does in that part of the service. Each row shows its type as a tag. Automatic, the first choice, works it out from the session’s name and what is linked to it.',
          list: [
            'Songs: while Auto runs, finds the song being sung among those linked and puts its slides up. Verses and notes stay off the screens unless the session has its own Auto live choice.',
            'Sermon, Prayer, Scripture reading and Communion: verses go up, and so do AI notes (points, applications, quotes and summaries), as Auto live allows.',
            'Announcements, Offering, Closing and Other: verses only.'
          ]
        },
        {
          h: 'Running the sessions',
          p: 'Start on a row runs that session on the schedule’s timer, and the row shows the time left. Shift+N (Next session) starts the next one.',
          list: [
            'A session counts down to the end the schedule gives it, however late it began: its Start time plus its Duration, or with Use durations off the next session’s Start time. Dynamic adjustment, below, moves those ends. A session with no Start time runs its Duration from when it began; when Auto moves to it, that is when the room began it, not when Auto was sure.',
            'On a timer of the type Elapsed time, a session counts up from when it began.',
            'Auto play starts the next session when the current one runs out.',
            'Use durations gives each session its Duration. Off, a session runs until the next one’s Start time; one without a start time, or the last one, still uses its duration.',
            'Trigger once fires each slide trigger only the first time its session starts.',
            'Dynamic adjustment: No adjustment, Compress remaining (shortens the sessions still to come so the service ends on time) or Shift all (moves every later start time).'
          ]
        },
        {
          h: 'Timers',
          p: 'Timers are in the Timer tab, on the right of the Presentation and Bible screens. A new library has one, Session timer. Rename, change or delete it like any other, and press + New timer for more, such as a countdown to midnight that runs beside the service.',
          list: [
            'Press Start, Pause or Reset on a timer’s card. The arrow shows its settings: Name, Type and Time.',
            'Type is Countdown (a length), Countdown to time (a time of day) or Elapsed time (counts up).',
            'A new type or time on a timer that is running takes effect when you press Reset.',
            'Allows overrun keeps the timer counting below zero, in red. Off, it stops at 0:00.',
            'While a session runs on a timer, its card shows the session’s name. Reset gives the timer back its own time.',
            'Slides, props, messages and stage layouts can each show any timer. Slide actions and macros can start, pause and reset one.',
            'A timer that is running goes on when you close AutoSermon and open it again.',
            'Right-click a timer to duplicate or delete it. What showed a deleted timer shows nothing in its place, and a schedule that ran on it has no timer.'
          ]
        },
        {
          h: 'Timer actions',
          p: 'A timer can do something by itself at a time on its clock. In its settings, press + Add action, choose what it does, and type the time: 1:00 left, for example, or 5:00 elapsed on an Elapsed time timer.',
          list: [
            'Show slide puts up a slide, such as a full-screen countdown at 1:00 and a video at 0:00.',
            'The rest are the actions a slide or a macro can have: Clear, Look, Stage, Props, Message, Media, Audio, Macro and more (see Slide actions).',
            'Stage message… tells the platform the time is up: type Time up and set it to 0:00. It comes down when the timer is reset or the next session starts, unless another message has been put up since.',
            'Click an action to change it, or × to remove it.'
          ]
        },
        {
          h: 'Timer on screens',
          p: 'A timer shows wherever you add one: on a slide, on a theme for every slide that uses it, on a prop to keep it up over everything, in a message, or in a stage layout. In the editor, choose Timer among the tools at the top; in the Text tab, choose its Timer and Format, Show name, Hide when timer is inactive, When timer ends, On overrun and Pulse each second.'
        },
        {
          h: 'Following the order of service',
          p: 'Auto in the header runs the loaded schedule: it follows the songs, puts up scripture and moves presentations on from what it hears.',
          steps: [
            'Load the schedule on the Schedule screen. Give the sessions start times: with them, the printed times move the service on. Without them, the app moves on from what it hears.',
            'Click Auto in the header and choose Start — followed by the schedule’s name.',
            'AutoSermon starts transcription, turns Auto live on and places the service at the session due now. The Auto button then shows the current session.'
          ],
          list: [
            'A Songs session stays open while the room is still singing, up to 20 minutes past its time. Everything after it then runs that much later.',
            'A sermon with a presentation stays open while its slides are still moving.',
            'While a presentation is followed, the Auto menu shows its name and the slide it is on.',
            'While Auto runs, transcription stays on.',
            'A session you start yourself opens on its trigger or, with none, on the first slide of the presentation linked to it. One that Auto moves to waits for what is sung or said.',
            'Auto live can be turned off while Auto runs: in the Detected panel, in the Auto menu, or with A. Nothing then goes up or comes down by itself, and the Auto button turns amber.',
            'Stop running the service, in the Auto menu, hands everything back.'
          ],
          note: 'If starting shows “Nothing to follow”, no session has a presentation or playlist linked. Choose one under Presentation or playlist when you edit a session.'
        },
        {
          h: 'Taking over',
          p: 'If the app is on the wrong session, move it yourself. It stays where you put it for that session’s duration, and the rest of the schedule runs later by the same amount.',
          steps: [
            'Open the Auto menu and click the session the service is really on, or press Start on its row in Schedule.',
            'The menu shows Held on and the session’s name.',
            'To go back to the printed times, choose Resume order of service.'
          ],
          note: 'If you load a different schedule while Auto is running, the Auto menu offers Switch to that schedule. The running service does not change until you choose it.'
        }
      ]
    },

    /* ------------------------------------------------------------------ recorder */
    {
      id: 'recorder',
      title: 'Recording the service',
      crumb: 'Running a service / Recording the service',
      lede: 'Record video and audio of the service to files on this computer.',
      sections: [
        {
          h: 'Video and audio',
          p: 'The Recorder screen has two recorders side by side. Video records a camera with a microphone mixed in; Audio records a microphone on its own. The audio recorder is off until you press Enable audio recording, or switch on Audio-only recording in Settings → Recorder.'
        },
        {
          h: 'Making a recording',
          steps: [
            'Open Recorder in the header.',
            'At the top of the Video panel, pick the camera and the microphone to mix in.',
            'Wait for READY and the camera preview.',
            'Press the round record button. The clock runs and REC shows over the preview.',
            'Press ▮▮ to pause and ▶ to carry on in the same file.',
            'Press the record button again to stop. A message gives the saved file’s path.'
          ],
          list: [
            'The Audio panel has its own microphone and record button, and Disable to turn it off again.',
            'CAM turns the camera off; Turn camera on brings it back.',
            'If a device is missing, right-click the screen and choose Refresh devices. Recorder settings… is on the same menu.'
          ]
        },
        {
          h: 'Shift+R from any screen',
          p: 'Shift+R starts and stops recording from any screen: video, and audio too when Audio-only recording is on. Change or turn off the key in Settings → Hotkeys (Start / stop recording).'
        },
        {
          h: 'Where files go',
          p: 'Recordings go to the recordings folder in AutoSermon’s data folder, in a video and an audio folder. Choose another place with Settings → Recorder → Output folder, which also shows the free space.',
          list: ['To see them, right-click the Recorder screen and choose Open recordings folder, or press Open folder in Settings → Recorder.']
        },
        {
          h: 'File names',
          p: 'Each file is named after the session that was running when the take started, then the date and time. With no session, it uses the transcript’s title, or else Service.',
          code: 'Sermon-2026-09-27_10-30-00.mp4'
        },
        {
          h: 'Format and quality',
          p: 'Recordings are MP4, or WebM where this computer cannot make MP4. The format shows at the top right of each recorder.',
          list: [
            'Video bitrate, in Settings → Recorder, runs from 2 Mbps (small files) to 20 Mbps (archival). 6 Mbps is recommended.',
            'An hour of video takes about 2.7 GB at 6 Mbps, and about 9 GB at 20 Mbps.'
          ]
        },
        {
          h: 'Disk space',
          p: 'The Storage bar at the top of the Recorder screen shows how full the recordings drive is. It turns amber and then red as space runs low.',
          note: 'Under 2 GB free, a warning appears during a take: the recording may stop early. Free space or choose another output folder before the service.'
        },
        {
          h: 'With no camera',
          p: 'Without a camera, the Video panel says No camera found and the record button stays off. Shift+R warns that nothing is being recorded.',
          list: [
            'To record sound only, turn on Audio-only recording and use the Audio panel’s record button, or Shift+R.',
            'If the camera opens but its microphone does not, the video records without sound and the panel says so.',
            'When a device cannot be opened, the panel offers Retry camera or Retry microphone, and Troubleshoot…, with Request access and Open permission settings.'
          ]
        }
      ]
    },

    /* -------------------------------------------------------------- assistant */
    {
      id: 'assistant',
      title: 'The assistant',
      crumb: 'Running a service / The assistant',
      lede: 'Ask for anything you can do in AutoSermon, in your own words, and the assistant does it.',
      sections: [
        {
          h: 'Opening it',
          p: 'Press Shift+A, or Assistant in the header. It opens beside the screen you are on. Type a request and press Enter; Shift+Enter starts a new line, and Esc closes the drawer.',
          list: [
            '+ starts a new conversation. The ⋯ menu has Copy transcript, New conversation and AI providers….',
            'Drag the drawer’s left edge to make it wider or narrower; double-click the edge to reset it.'
          ]
        },
        {
          h: 'What it can do',
          p: 'What the app’s screens do: slides and songs, playlists, props, messages, themes, looks, stage screens, outputs, the timer and schedules, scripture and translations, transcription, recording, the stream and an ATEM, media, MIDI and hotkeys, network and sync, settings, imports, exports, backups and updates.',
          list: [
            'Make a slide that says Welcome to church, in Sample Service.',
            'Create a prop with our logo in the top right corner.',
            'Create a schedule for Sunday: worship 20 minutes, announcements 5, sermon 40.',
            'Show “Wrap up in 5 minutes” to the band.',
            'Switch to the Worship look.',
            'Cut to the pulpit camera.',
            'Use the second microphone for transcription.',
            'Back up everything.'
          ],
          note: 'When it needs something you have not said, such as a file, which presentation, a size or a start time, it asks, and lists the choices.'
        },
        {
          h: 'Files',
          p: 'Press the paperclip, or drop files on the drawer, up to 12 at a time.',
          list: [
            'Pictures, videos and audio go into the media library at once, ready to place.',
            'Presentations and documents wait until you ask for them to be imported. It asks which folder they go in, or which presentation they join.'
          ]
        },
        {
          h: 'What it asks first',
          list: [
            'Deleting, or removing or rewriting what is already there, shows a card naming exactly what goes, with Confirm and Cancel. Taking songs out of a playlist, replacing a slide’s words and restyling a theme are examples. Nothing happens until you press Confirm.',
            'Signing out, restarting or quitting the app, and installing an update ask the same way.',
            'Adding to something, or making something new, does not ask.',
            'Changing what the screens show happens when you ask for it, and shows the same card when you did not.',
            'Under each reply is a line for each thing it did. The link on a line, such as Open in editor, shows what it made.'
          ]
        },
        {
          h: 'Keys and passwords',
          p: 'Do not type an API key, password or PIN into the assistant. It opens the Settings page where it belongs instead, such as AI providers for a key or Network for a PIN. Purchases open the checkout in your browser.'
        },
        {
          h: 'Undo and Stop',
          list: [
            'Undo that puts back what the assistant’s last request changed.',
            'Stop, in place of Send while it works, ends the request.'
          ]
        },
        {
          h: 'What it needs',
          p: 'AutoSermon Cloud, when you are signed in, or your own AI provider under Settings → AI providers. It uses the Default provider and model set there. On AutoSermon Cloud each request uses AI credits.',
          list: [
            'AI assistant, in Settings → AI providers, turns it on or off. When it is off, the drawer says so, with Turn on.',
            'With no AI provider, the drawer offers Sign in and Set up AI provider.'
          ]
        }
      ]
    },

    /* ---------------------------------------------------------------- hotkeys */
    {
      id: 'hotkeys-midi',
      title: 'Hotkeys and MIDI',
      crumb: 'Running a service / Hotkeys and MIDI',
      lede: 'Run the desk from the keyboard or a MIDI controller, and choose which key or control does what.',
      sections: [
        {
          h: 'Default shortcuts',
          p: 'These work from any screen unless noted, and the F-keys work while you type in a field too. On a Mac, Shift is shown as ⇧; on a Mac laptop, press fn with an F-key, or turn on “Use F1, F2, etc. keys as standard function keys” in System Settings → Keyboard → Keyboard Shortcuts → Function Keys.',
          list: [
            'Next slide: Space, → or PageDown. Presentation screen; on the Bible screen, the next verse.',
            'Previous slide: Backspace, ← or PageUp. Presentation screen; on the Bible screen, the verse before.',
            'Clear output: F1. Every layer.',
            'Clear slide layer: F2. Leaves the background up.',
            'Clear media layer: F3. Leaves the slide up.',
            'Clear props: F4.',
            'Clear audio: F5.',
            'Clear messages: F6.',
            'Clear video input: Shift+V.',
            'Start / stop transcription: Shift+T.',
            'Auto live on / off: A.',
            'Start / stop recording: Shift+R.',
            'Start / pause timer: Shift+S. The timer the current session is on, or the first one in the Timer tab.',
            'Next session: Shift+N. Starts the next session of the schedule.',
            'Quick timer: Shift+Space. Asks how many minutes, and which timer if there are several, then starts a countdown without leaving the screen you are on.',
            'Import text: Shift+I.',
            'Slide search: Ctrl+K (⌘K on Mac).',
            'Open AI assistant: Shift+A.',
            'Settings: Ctrl+, (⌘, on Mac).'
          ]
        },
        {
          h: 'Other keys',
          p: 'To see every key as it is set now, press ? or choose Help → Keyboard Shortcuts (Ctrl+/, or ⌘/ on Mac).',
          list: [
            'Esc closes the dialog or panel on top, or leaves the field you are typing in.',
            'Shift+Enter sends the selected verse, search result or Detected card live on the Bible screen.',
            'Enter sends the selected verse in the chapter browser live.',
            'Enter on a row of the Schedule screen starts that session. Alt+↑ and Alt+↓ (⌥↑ and ⌥↓ on Mac) move it.',
            'Ctrl+Enter (⌘Enter on Mac) saves the session dialog.',
            '→, ←, PageDown and PageUp always step through the slides, or the verses on the Bible screen, even with Next slide or Previous slide turned off.',
            'In a field you are typing in, the keys type: shortcuts with Ctrl (⌘ on Mac) and the function keys still work there. Press Esc to leave the field and use the others.'
          ]
        },
        {
          h: 'Changing a shortcut',
          steps: [
            'Open Settings → Hotkeys, or press Edit shortcuts… in the keyboard shortcuts list (?).',
            'Press Set beside the action. The row reads Press keys….',
            'Press the new key or keys. Cancel, or Esc, keeps the old one.'
          ],
          list: [
            'A key another shortcut already uses is refused, with a message naming that action.',
            'The checkbox at the end of a row turns that shortcut off.',
            'Reset to defaults puts every key back, after asking.',
            'Voice commands → Screen commands lets spoken commands such as “next slide” and “clear screen” act while transcription runs (see Requests from the room).'
          ]
        },
        {
          h: 'Song-section keys',
          p: 'On the Presentation screen, one key sends the first slide of a section live, such as C for Chorus. The keys are set in Settings → Songs & lyrics (see Songs and following).',
          note: 'A section key that a shortcut also uses, such as A for Auto live, runs the shortcut instead.'
        },
        {
          h: 'The menu bar',
          list: [
            'File: New Playlist (Ctrl+Shift+N), New Presentation (Ctrl+N), Import… (Ctrl+O), Export… (Ctrl+Shift+E), Back Up… (⌥⌘B on a Mac), Restore from Backup…, Settings… (Ctrl+,), Exit.',
            'Edit: Undo, Redo, Cut, Copy, Paste, Delete, Select All, Find Slide… (Ctrl+K).',
            'View: Actual Size, Zoom In, Zoom Out, Toggle Full Screen.',
            'Output: Audience On (Ctrl+Enter), Audience Off, Stage On, Stage Off, Clear Output (Ctrl+Shift+X), Looks (each saved look, then Edit Looks…), Output Settings….',
            'Help: Keyboard Shortcuts (Ctrl+/), Documentation, Report an Issue, Check for Updates…, Open Log Folder, About AutoSermon.'
          ],
          note: 'On a Mac, use ⌘ for Ctrl and ⌥ for Alt. About AutoSermon, Check for Updates… and Settings… are in the AutoSermon menu there, and there is a Window menu.'
        },
        {
          h: 'MIDI mappings',
          p: 'A MIDI pedal, pad or lighting desk can run the same actions as the keyboard, from any screen.',
          steps: [
            'Connect the controller and open Settings → MIDI. Press Refresh devices if it is not listed.',
            'Under Actions from MIDI, leave Input on All inputs or pick the controller.',
            'Press Add mapping. A new row appears, its button reading Press a control….',
            'Press the pedal, pad or key you want to use. The button now names its channel and note or CC number, such as Ch 3 · Note 60.',
            'Choose the action from the list beside it.'
          ],
          list: [
            'Actions: Next slide, Previous slide, Clear output, Clear slide layer, Clear media layer, Clear props, Clear messages, Clear video input, Clear audio, Start timer, Pause timer, Reset timer, Next session, Start / stop transcription.',
            'Press a mapping’s button to teach it a different control. Remove deletes it.'
          ],
          note: 'If the page says MIDI is not available on this computer, or MIDI access was refused, mappings will not work. Reconnect the device, then press Retry or Refresh devices.'
        }
      ]
    },

    /* ------------------------------------------------------- backups and updates */
    {
      id: 'backups-updates',
      title: 'Backups and exports',
      crumb: 'Running a service / Backups and exports',
      lede: 'Keep a copy of your library, restore it, and move services and presentations to another computer.',
      sections: [
        {
          h: 'Backing up',
          steps: [
            'Choose File → Back Up… (⌥⌘B on a Mac).',
            'Leave Include media files on to keep everything, or turn it off to leave out your pictures, videos and audio.',
            'Click Back Up…, then choose where to save it. The file is named with the date, such as AutoSermon-backup-2026-09-27.asbak.'
          ],
          list: [
            'Included: every presentation, playlist and folder, themes and their categories, props, messages and message themes, stage layouts, text import templates, schedules, media and its folders, and your settings, looks included.',
            'Not included: Bible translations, speech models, transcripts, recordings, your sign-in, API keys and the stream key.',
            'Without media files, a backup is a few megabytes and its name ends in -no-media. Use it to move your changes to a computer that already has the same media, such as from a laptop to the church computer.'
          ],
          note: 'Keep a backup somewhere other than this computer, such as a USB drive or a cloud folder. A Microsoft Store copy keeps its data in the Store’s own folder for the app, and uninstalling deletes it, so back up first. Settings → General → App data folder → Open folder shows where the library is.'
        },
        {
          h: 'Restoring a backup',
          steps: [
            'Choose File → Restore from Backup….',
            'Pick the .asbak file.'
          ],
          p: 'The backup replaces the whole library and your settings, and empties Recovery. It does not ask first. The library it replaces is saved, without its media, as a pre-restore backup in the library folder. If the backup uses media files this computer does not have, AutoSermon names them: add the same files to Media and they are back wherever they were used.',
          note: 'To add a backup’s contents alongside your library instead, open it with File → Import…. For a service, presentation or theme file, use File → Import… too.'
        },
        {
          h: 'Exporting a service or presentation',
          p: 'File → Export… (Ctrl+Shift+E, or ⌘⇧E on Mac) saves the open playlist as a service file (.assvc), with its presentations, themes, media and the schedule that uses them. With no playlist open, it saves the open presentation (.asitem).',
          list: [
            'Right-click a playlist and choose Export playlist, or a presentation and choose Export…, to export that one.',
            'Themes export from Settings → Themes (right-click, Export), and text import templates from Settings → Text import templates.',
            'On the other computer, File → Import… (Ctrl+O, or ⌘O on Mac) adds them as new copies. Nothing already there is replaced.'
          ]
        },
        {
          h: 'Deleted items and updates',
          list: [
            'Deleted items, playlists and schedules wait in Settings → Recovery: see Removing and restoring, in Library and playlists.',
            'To install a new version, see Updates, in Install AutoSermon.'
          ]
        }
      ]
    },

    /* --------------------------------------------------------- troubleshooting */
    {
      id: 'troubleshooting',
      title: 'Troubleshooting',
      crumb: 'Running a service / Troubleshooting',
      lede: 'Fix the problems that come up at the media desk, from the messages AutoSermon shows.',
      sections: [
        {
          h: 'No audio, or the wrong microphone',
          steps: [
            'Open Settings → Transcription.',
            'Choose the microphone or mixer input under Microphone. If the names are missing, press Test once.',
            'Press Test and speak. The Input level bar should move.',
            'Leave Noise reduction off for a choir: it can cut held notes.'
          ],
          note: 'If the transcript shows “Microphone access was denied”, press Request access in the message, or Allow in Settings → Transcription. The recorder has its own microphone choices in Settings → Recorder.'
        },
        {
          h: 'The speech engine will not install or start',
          p: 'When transcription cannot start, the transcript shows why, with Try again and Transcription settings.',
          list: [
            '“… is not installed. Install it in Settings → Transcription.”: press Install beside the model.',
            '“Could not download …”, “… download was incomplete” or “The speech engine download is damaged”: try again on a steady connection.',
            '“The speech engine is missing a file. Reinstall AutoSermon.”: reinstall from autosermon.app. Your library is kept.',
            '“The speech engine is not installed.”: this model needs the speech engine. Press Get engine, or Locate engine to choose one already on this computer, or choose another model.',
            '“… Using local transcription instead.” (or cloud) means the chosen mode could not start and the other one did.'
          ]
        },
        {
          h: 'Transcription is slow or falls behind',
          p: '“Transcription is falling behind. Skipping audio to catch up.” means the model is too slow for this computer, and some speech is lost.',
          list: [
            'In Settings → Transcription, use the model marked Recommended.',
            'Check speed, beside an installed model, says whether it keeps up on this computer. Only just keeps up here and Too slow here are likely to fall behind during a service.',
            'If the page says This engine is outdated and slow, press Update engine.',
            'Close other heavy programs, such as video editors and streaming software, or switch Mode to Cloud.',
            '“The speech engine keeps stopping”: stop and start transcription to try the engine again.'
          ]
        },
        {
          h: 'A verse is not detected or not shown',
          list: [
            'Read the transcript. If the reference was misheard, the microphone or the model is the problem, not detection.',
            'Check the Detected panel on the Bible screen. A verse found there but not shown was held back, not missed.',
            'Auto live must be on, in the Detected panel. A paraphrase goes up by itself only at or above the percentage beside it (85 by default). An amber Auto button means it is off.',
            'A card marked Held back is a chapter heard without its verse; send it yourself.',
            'During a Songs session, verses stay off the screens unless the session has its own Auto live choice.',
            'The session’s Auto live, in Schedule, may be set to Nothing or leave out Verses.',
            'Settings → Bible & AI → General → Auto live sends must include Verses.',
            'A verse the followed presentation quotes goes up as that slide instead.'
          ]
        },
        {
          h: 'Songs or slides are not followed',
          list: [
            'They are only followed while Auto is running. Check the header.',
            'An amber Auto button means Auto live is off. Turn it on in the Auto menu.',
            'The song or slides must be linked to the session, by themselves or in a playlist: choose them under Presentation or playlist when you edit it. With nothing linked, nothing is followed there unless Follow songs outside the session is on, in Settings → Bible & AI → General.',
            'For singing, the session’s type must be Songs. Check the tag on its row in Schedule and change the Type if it is wrong.',
            'The lyrics must be on the slides. A short song followed as speech is told by the Songs folder, by section names or by its CCLI number.',
            'If the Auto menu shows Held on, choose Resume order of service to go back to the printed times.'
          ]
        },
        {
          h: 'Output is on the wrong screen',
          steps: [
            'Open Settings → Outputs → Screens.',
            'For each screen, set Display to the monitor it belongs on, Pick automatically, or Movable window.',
            'Make sure the screen is Enabled.'
          ],
          list: [
            'In Windows display settings, set the displays to Extend. Duplicated displays count as one screen.',
            '“All outputs are switched off” means no screen is enabled. Turn one on in Settings → Outputs.',
            'An output whose monitor is unplugged shows Disconnected under Display and opens nowhere else. Plug the monitor back in, or choose another Display.'
          ]
        },
        {
          h: 'The web display will not load on a phone',
          steps: [
            'In Settings → Outputs → Web display, turn Web display on (Standard and above) and copy the URL.',
            'Open that address on the phone, exactly as shown, for example http://192.168.1.20:9876/display.',
            'Connect the phone to the same network as the computer, not a guest network or mobile data.'
          ],
          list: [
            'The first time the server starts, Windows asks whether to allow AutoSermon on the network. Allow it on private networks. If it was refused, allow AutoSermon in Windows Security → Firewall & network protection → Allow an app through firewall. On a Mac with the firewall on, allow incoming connections when asked.',
            '“Port … is already in use”: choose another Server port in Settings → Network, press Start server and use the new URL.',
            'A black page means nothing is live, or the screen it mirrors is off. Change Mirrors to pick the screen.',
            'The web display needs no PIN. The PINs in Settings → Network are for the phone pages.'
          ]
        },
        {
          h: 'A schedule will not load from another computer',
          p: 'From network…, on the Schedules ▾ menu of the Schedule screen, reads the schedule another AutoSermon computer has loaded.',
          list: [
            '“No other AutoSermon computers found on this network”: press Start server on the other computer in Settings → Network, and connect both computers to the same network.',
            '“… does not share its schedule with this computer”: on that computer, add the address the message names under Settings → Network → Network sync → Peers.',
            '“… did not answer”: check that the other computer is on and its local server is running.',
            'Without a network, use Schedules ▾ → Export… on one computer and From file… on the other.'
          ]
        },
        {
          h: 'Camera or microphone blocked on a Mac',
          steps: [
            'Open the page of the device: Settings → Transcription for the microphone, Settings → Inputs or Recorder for a camera. While the system blocks it, Microphone access or Camera access is at the top.',
            'Press Allow and answer the system’s question.',
            'If nothing is asked, open System Settings → Privacy & Security → Microphone (or Camera), turn on AutoSermon, then quit and reopen it.'
          ],
          note: 'On Windows, Allow opens Windows privacy settings. Turn on access for the microphone or camera, and let desktop apps use it.'
        },
        {
          h: 'A recording is empty',
          p: '“The video recording is empty. Check the selected device.” means no picture or sound reached the file, and no file was kept.',
          list: [
            'Close other programs that may hold the camera, such as video calls.',
            'If Settings → Recorder shows Camera access or Microphone access, press Allow.',
            'Reconnect the device, right-click the Recorder screen and choose Refresh devices.',
            'Pick the camera and microphone by name instead of the default.',
            'Make a short test take before the service.'
          ]
        },
        {
          h: 'Update problems',
          list: [
            '“Could not check for updates” or “Could not download the update”: check the internet connection, then press Try again in What’s new or Check for updates in Settings → General.',
            '“Updates are not available for this installation”: download and install the current version from autosermon.app.'
          ]
        },
        {
          h: 'Logs and reporting a problem',
          p: 'Help → Open Log Folder shows AutoSermon’s logs. The main log is main.log.',
          note: 'Help → Report an Issue opens the contact page. Include main.log and the time the problem happened.'
        }
      ]
    }
  ]
}
