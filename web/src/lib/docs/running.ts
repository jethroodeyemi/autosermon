import type { DocGroup } from '../content'

export const RUNNING: DocGroup = {
  name: 'Running a service',
  items: [
    /* ------------------------------------------------------------ order of service */
    {
      id: 'order-of-service',
      title: 'Order of service and timer',
      crumb: 'Running a service / Order of service and timer',
      lede: 'Build the running order on the Timer screen, time each part of the service, and let AutoSermon follow it.',
      sections: [
        {
          h: 'Schedules',
          p: 'The Timer screen holds one schedule at a time: the running order for a service. Its name is beside the Timer title; click it to rename the schedule.',
          list: [
            'Load schedule ▾ → Load schedule lists your saved schedules. Pick one to load it, or choose Start new schedule… and name it.',
            'Save template saves a copy under a new name; the current schedule stays loaded. Save as template, on the Load schedule ▾ menu, does the same.',
            'Schedules lists every saved schedule, with Load and × (delete). Save current as template is at the bottom.',
            'Load schedule ▾ → Export schedule… saves the loaded schedule as a schedule file (.assched), for From file… on another computer.'
          ],
          note: 'A deleted schedule goes to Settings → Recovery, where Restore brings it back. Deleting the loaded schedule clears the Timer too.'
        },
        {
          h: 'Getting a schedule in',
          p: 'The first four are under Load schedule ▾ → Load schedule.',
          list: [
            'From file… loads a schedule file (.assched), or the schedule in a service file (.assvc).',
            'From image (AI) reads a photo or screenshot of a printed run sheet into the loaded schedule, in place of its items, and names it Imported schedule. Start a new schedule first to keep the one loaded. It needs an AI provider.',
            'From network… loads the schedule another AutoSermon computer on your network has, as a new schedule.',
            'Build one from a playlist makes a schedule with one timed item per playlist item, named after the playlist with “(songs)” added. Each song’s item names the playlist under Songs. Load into timer schedule, on a playlist’s right-click menu, does the same.',
            'File → Import… with a run sheet (Word, PDF or text) makes a schedule for each service on the sheet. Import the song sheets in the same pick and each service gets its own playlist, named under Songs on the items that sing from it.'
          ],
          note: 'From network… needs the other computer’s local server running, with this computer’s IP address under Settings → Network → Network sync → Peers there. If it is missing, the message names the address to add.'
        },
        {
          h: 'Adding items',
          steps: [
            'Press + Add session.',
            'Name the item under Session, for example Praise & Worship.',
            'Check the Type. It is guessed from the name; change it if the guess is wrong.',
            'Set a Start time if the item has one. Left empty, the item follows the one before.',
            'Set the Duration in minutes and, optionally, the Minister and Notes.',
            'For a singing item, pick its playlist under Songs. For a sermon with slides, pick it under Presentation, where items are listed by folder. Type in either list to find one.',
            'Press Add session, or Ctrl+Enter (⌘Enter on a Mac).'
          ],
          list: [
            'While Auto runs, a session follows only what it names under Songs and Presentation; one with no playlist puts no song up. To have it use the songs of the rest of the service, turn on Follow songs outside the session in Settings → Bible & AI → General.',
            'Auto live, in the same dialog, sets what may go on screen by itself during this item: Use the setting (Settings → Bible & AI), Nothing, or your pick of Songs, Verses, Points, Applications, Quotes and Summaries. Nothing includes songs: the song slides are yours to put up. A row with its own choice shows a tag: Nothing auto, or Auto and the number chosen.',
            'Each row has Start, Edit and ×. Right-click a row for Start, Edit, Duplicate, Move up, Move down and Delete.',
            'Drag rows to reorder them, or select one and press Alt+↑ or Alt+↓ (⌥↑ or ⌥↓ on Mac). Enter starts the selected row.',
            'Click the minister cell to type a name in place.',
            'Trigger sends a chosen slide live when the item starts: pick the Service item and the Slide, each with a search box. It is offered only for items with no Songs playlist; an item imported or built from a playlist keeps the trigger it came with until you choose another playlist. Once fired, the ◈ trigger tag dims; Reset triggers arms them all again.'
          ]
        },
        {
          h: 'Session types',
          p: 'The Type sets what the app does in that part of the service. Each row shows its type as a tag. From the name reads the type from the session name.',
          list: [
            'Songs: while Auto runs, follows the songs on its playlist and puts them up, unless its Auto live leaves out Songs. Verses and notes stay off the screens unless the item has its own Auto live choice.',
            'Sermon, Prayer, Scripture reading and Communion: verses go up, and so do AI notes (points, applications, quotes and summaries), as Auto live allows.',
            'Announcements, Offering, Closing and Other: verses only.'
          ]
        },
        {
          h: 'The countdown',
          p: 'Choose Countdown and set Hours, Minutes and Seconds, or choose Countdown to time and set a Target time. In the Hours, Minutes and Seconds fields, ↑ and ↓ change the value by 1, or by 10 with Shift held.',
          list: [
            'Start and Pause run the clock (Shift+S). Reset returns it to the time you set.',
            'A new type, time or target time takes effect when you press Reset.',
            'Start on a row runs that item. Shift+N (Stage go next) starts the next item.',
            'An item counts down to the end the order of service gives it, however late it began: its Start time plus its Duration, or with Use durations off the next item’s Start time. Dynamic adjustment, below, moves those ends. An item with no Start time runs its Duration from when it began; when Auto moves to it, that is when the room began it, not when Auto was sure.',
            'Auto play starts the next item when the current one runs out.',
            'Allow overrun keeps the clock counting below zero, in red, when an item runs over. Off, the clock stops at 0:00.',
            'Use durations sets the clock to each item’s Duration. Off, an item runs until the next item’s Start time; an item without a start time, or the last one, still uses its duration.',
            'Trigger once fires each slide trigger only the first time its item starts.',
            'Dynamic adjustment: No adjustment, Compress remaining (shortens the items still to come so the service ends on time) or Shift all (moves every later start time).',
            'Compact shows only the clock, the item and what is next. Exit compact, or Esc, leaves it.',
            'Remote link copies the remote control address for a phone (see Web display and phone pages).'
          ]
        },
        {
          h: 'The Timer tab',
          p: 'The Timer tab, beside Audio, Messages, Props, Stage and Macros on the right of the Presentation and Bible screens, runs the same timer without leaving the slides. Set its Type, Time and Allows overrun, then Start, Pause or Reset it; a new Type or Time takes effect when you press Reset. Below, each session of the loaded schedule has its own start button, and Next starts the one after the current session.'
        },
        {
          h: 'Timer on screens',
          p: 'Show timer, in Settings → Outputs → Timer, puts the countdown in the corner of every audience screen, and Timer on this screen, in Settings → Outputs → Screens, sets it for one screen (see Timer on a screen, in Scripture and AI notes). For a countdown on a slide, choose Add timer in the slide editor; it has its own format, Show session name, Hide when timer is inactive, When timer ends and On overrun options.'
        },
        {
          h: 'Following the order of service',
          p: 'Auto in the header runs the loaded schedule: it follows the songs, puts up scripture and moves presentations on from what it hears.',
          steps: [
            'Load the schedule on the Timer screen. Give the items start times: with them, the printed times move the service on. Without them, the app moves on from what it hears.',
            'Click Auto in the header and choose Start — followed by the schedule’s name.',
            'AutoSermon starts transcription, turns Auto live on and places the service at the item due now. The Auto button then shows the current item.'
          ],
          list: [
            'A Songs item stays open while the room is still singing, up to 20 minutes past its time. Everything after it then runs that much later.',
            'A sermon with a presentation stays open while its slides are still moving.',
            'While a presentation is followed, the Auto menu shows its name and the slide it is on.',
            'While Auto runs, transcription stays on and slide triggers do not fire.',
            'Auto live can be turned off while Auto runs: in the Detected panel, in the Auto menu, or with A. Nothing then goes up or comes down by itself, and the Auto button turns amber.',
            'Stop running the service, in the Auto menu, hands everything back.'
          ],
          note: 'If starting shows “No songs to follow”, no session names a playlist with song items in it. Name a playlist under Songs on the singing items.'
        },
        {
          h: 'Taking over',
          p: 'If the app is on the wrong item, move it yourself. It stays where you put it for that item’s duration, and the rest of the schedule runs later by the same amount.',
          steps: [
            'Open the Auto menu and click the item the service is really on, or press Start on its row in Timer.',
            'The menu shows Held on and the item’s name.',
            'To go back to the printed times, choose Resume order of service.'
          ],
          note: 'If you load a different schedule in Timer while Auto is running, the Auto menu offers Switch to that schedule. The running service does not change until you choose it.'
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
          p: 'Recordings go to the recordings folder in AutoSermon’s data folder, in a video and an audio folder. Choose another place with Settings → Recorder → Output folder.',
          list: [
            'Right-click the Recorder screen and choose Open recordings folder to see them.',
            'Settings → Recorder → Recordings folder shows the free space, with Open folder beside it.'
          ]
        },
        {
          h: 'File names',
          p: 'Each file is named after the item shown as Current on the Timer when the take started, then the date and time. With no item, it uses the transcript’s title, or else Service. Settings → Recorder → File name chooses Session and time or Time only.',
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
          note: 'When it needs something you have not said, such as a file, which item, a size or a start time, it asks, and lists the choices.'
        },
        {
          h: 'Files',
          p: 'Press the paperclip, or drop files on the drawer, up to 12 at a time.',
          list: [
            'Pictures, videos and audio go into the media library at once, ready to place.',
            'Presentations and documents wait until you ask for them to be imported. It asks which folder they go in, or which item they join.'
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
            'Blackout: Shift+B.',
            'Start / stop transcription: Shift+T.',
            'Auto live on / off: A.',
            'Start / stop recording: Shift+R.',
            'Start / pause stage timer: Shift+S.',
            'Stage go next: Shift+N. Starts the next schedule item.',
            'Quick timer: Shift+Space. Asks how many minutes, then starts a countdown without leaving the screen you are on.',
            'Quick import: Shift+I.',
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
            'Enter sends the selected verse in the chapter browser live, when Go live on Enter key is on.',
            'Enter on a Timer row starts that item. Alt+↑ and Alt+↓ (⌥↑ and ⌥↓ on Mac) move it.',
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
          p: 'On the Presentation screen, one key sends the first slide of a song section live, such as C for Chorus. The keys are set in Settings → Songs & lyrics (see Songs and following).',
          note: 'A section key that a shortcut also uses, such as A for Auto live, runs the shortcut instead.'
        },
        {
          h: 'The menu bar',
          list: [
            'File: New Playlist (Ctrl+Shift+N), New Item (Ctrl+N), Import… (Ctrl+O), Export… (Ctrl+Shift+E), Back Up… (⌥⌘B on a Mac), Restore from Backup…, Settings… (Ctrl+,), Exit.',
            'Edit: Undo, Redo, Cut, Copy, Paste, Delete, Select All, Find Slide… (Ctrl+K).',
            'View: Actual Size, Zoom In, Zoom Out, Toggle Full Screen.',
            'Output: Audience On (Ctrl+Enter), Audience Off, Stage On, Stage Off, Clear Output (Ctrl+Shift+X), Blackout (Ctrl+Shift+B), Choose Display (Pick Automatically or a monitor), Looks (each saved look, then Edit Looks…).',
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
            'Actions: Next slide, Previous slide, Clear output, Clear slide layer, Clear media layer, Clear props, Clear messages, Clear video input, Clear audio, Blackout on / off, Start timer, Pause timer, Reset timer, Stage go next, Start / stop transcription.',
            'Press a mapping’s button to teach it a different control. Remove deletes it.'
          ]
        },
        {
          h: 'Testing MIDI out',
          p: 'To check a cable and port, pick the Output device under MIDI device, set the Channel, Note and Velocity under Test note, and press Send test note. With nothing connected, the card says No MIDI outputs connected.',
          note: 'If the page says MIDI is not available on this computer, or MIDI access was refused, mappings will not work either. Reconnect the device, then press Retry or Refresh devices.'
        }
      ]
    },

    /* ------------------------------------------------------- backups and updates */
    {
      id: 'backups-updates',
      title: 'Backups and exports',
      crumb: 'Running a service / Backups and exports',
      lede: 'Keep a copy of your library, restore it, and move services and items to another computer.',
      sections: [
        {
          h: 'Backing up',
          steps: [
            'Choose File → Back Up… (⌥⌘B on a Mac).',
            'Leave Include media files on to keep everything, or turn it off to leave out your pictures, videos and audio.',
            'Click Back Up…, then choose where to save it. The file is named with the date, such as AutoSermon-backup-2026-09-27.asbak.'
          ],
          list: [
            'Included: every item, playlist and folder, themes and their categories, props, messages and message themes, stage layouts, text import templates, schedules, media and its folders, and your settings, looks included.',
            'Not included: Bible translations, speech models, transcripts, recordings, your sign-in, API keys and the stream key.',
            'Without media files, a backup is a few megabytes and its name ends in -no-media. Use it to move your changes to a computer that already has the same media, such as from a laptop to the church computer.'
          ],
          note: 'Keep a backup somewhere other than this computer, such as a USB drive or a cloud folder. A Microsoft Store copy keeps its data in the Store’s own folder for the app, and uninstalling deletes it, so back up first. Settings → Version → App data folder → Open folder shows where the library is.'
        },
        {
          h: 'Restoring a backup',
          steps: [
            'Choose File → Restore from Backup….',
            'Pick the .asbak file.'
          ],
          p: 'The backup replaces the whole library and your settings, and empties Recovery. It does not ask first. The library it replaces is saved, without its media, as a pre-restore backup in the library folder. If the backup uses media files this computer does not have, AutoSermon names them: add the same files to Media and they are back wherever they were used.',
          note: 'To add a backup’s contents alongside your library instead, open it with File → Import…. For a service, item or theme file, use File → Import… too.'
        },
        {
          h: 'Exporting a service or item',
          p: 'File → Export… (Ctrl+Shift+E, or ⌘⇧E on Mac) saves the open playlist as a service file (.assvc), with its items, themes, media and the schedule that uses them. With no playlist open, it saves the open item (.asitem).',
          list: [
            'Right-click a playlist and choose Export playlist, or an item and choose Export…, to export that one.',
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
            'Open Settings → Transcription → Microphone.',
            'Choose the microphone or mixer input under Microphone. If the names are missing, press Test once.',
            'Press Test and speak. The Input level bar should move.',
            'Leave Noise reduction off for a choir: it can cut held notes.'
          ],
          note: 'If the transcript shows “Microphone access was denied”, press Request access in the message, or see Settings → Permissions. The recorder has its own microphone choices in Settings → Recorder.'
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
            'During a Songs item, verses stay off the screens unless the item has its own Auto live choice.',
            'The item’s Auto live, in the Timer, may be set to Nothing or leave out Verses.',
            'Settings → Bible & AI → General → Auto live sends must include Verses.',
            'A verse the followed presentation quotes goes up as that slide instead.'
          ]
        },
        {
          h: 'Songs are not followed',
          list: [
            'Songs are only followed while Auto is running. Check the header.',
            'An amber Auto button means Auto live is off. Turn it on in the Auto menu.',
            'The item’s type must be Songs. Check the tag on its Timer row and change the Type if it is wrong.',
            'The song must be in the playlist named under the item’s Songs. With none named, nothing is followed there unless Follow songs outside the session is on, in Settings → Bible & AI → General. Then it must be in the first playlist, in library order, that another item of the service names under Songs, or, if no item names one, the playlist holding an item a Trigger puts up. To be sure, name the playlist on this item.',
            'The song must be a song item with its lyrics on slides.',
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
            'Output → Choose Display moves the first output to another monitor.',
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
          p: 'From network…, under Load schedule ▾ → Load schedule on the Timer screen, reads the schedule another AutoSermon computer has loaded.',
          list: [
            '“No other AutoSermon computers found on this network”: press Start server on the other computer in Settings → Network, and connect both computers to the same network.',
            '“… does not share its schedule with this computer”: on that computer, add the address the message names under Settings → Network → Network sync → Peers.',
            '“… did not answer”: check that the other computer is on and its local server is running.',
            'Without a network, use Load schedule ▾ → Export schedule… on one computer and From file… on the other.'
          ]
        },
        {
          h: 'Camera or microphone blocked on a Mac',
          steps: [
            'Open Settings → Permissions and press Request beside Microphone or Camera.',
            'If it says Denied, open System Settings → Privacy & Security → Microphone (or Camera) and turn on AutoSermon.',
            'Quit and reopen AutoSermon, then press Re-check.'
          ],
          note: 'On Windows, Request opens Windows privacy settings. Turn on access for the microphone or camera, and let desktop apps use it.'
        },
        {
          h: 'A recording is empty',
          p: '“The video recording is empty. Check the selected device.” means no picture or sound reached the file, and no file was kept.',
          list: [
            'Close other programs that may hold the camera, such as video calls.',
            'Check permission in Settings → Permissions.',
            'Reconnect the device, right-click the Recorder screen and choose Refresh devices.',
            'Pick the camera and microphone by name instead of the default.',
            'Make a short test take before the service.'
          ]
        },
        {
          h: 'Update problems',
          list: [
            '“Could not check for updates” or “Could not download the update”: check the internet connection, then press Try again in What’s new or Check now in Settings → Version.',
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
