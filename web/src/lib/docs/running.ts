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
          p: 'The Timer screen holds one schedule at a time: the running order for a service. Changes save as you make them.',
          list: [
            'Load schedule ▾ → Load schedule lists your saved schedules. Pick one to load it, or choose Start new schedule… for an empty one.',
            'Save template saves a copy under a new name; the current schedule stays loaded.',
            'Schedules lists every saved schedule, with Load and × (delete).',
            'Load schedule ▾ → Export schedule… saves the loaded schedule as a schedule file (.assched), for From file… on another computer.'
          ],
          note: 'A deleted schedule goes to Settings → Recovery, where Restore brings it back. Deleting the loaded schedule clears the Timer too.'
        },
        {
          h: 'Getting a schedule in',
          p: 'The first four are under Load schedule ▾ → Load schedule.',
          list: [
            'From file… loads a schedule file (.assched), or the schedule in a service file (.assvc).',
            'From image (AI) reads a photo or screenshot of a printed run sheet. It needs an AI provider.',
            'From network… loads the schedule another AutoSermon computer on your network has, as a new schedule.',
            'Build one from a playlist makes a schedule with one timed item per playlist item, named after the playlist with “(songs)” added. Load into timer schedule, on a playlist’s right-click menu, does the same.',
            'File → Import… with a run sheet (Word, PDF or text) makes a schedule for each service on the sheet. Import the song sheets in the same pick and each service gets its own playlist.'
          ],
          note: 'From network… needs the other computer’s local server running, with this computer’s IP address under Settings → Network → Network sync → Peers there (shown once Sync mode is not Off). If it is missing, the message names the address to add.'
        },
        {
          h: 'Adding items',
          steps: [
            'Press + Add session.',
            'Name the item under Session, for example Praise & Worship.',
            'Check the Type. It is guessed from the name; change it if the guess is wrong.',
            'Set a Start time if the item has one. Left empty, the item follows the one before.',
            'Set the Duration in minutes and, optionally, the Minister.',
            'For a singing item, pick the playlist under Songs, or keep Service playlist (…), the list the rest of the service sings from. For a sermon with slides, pick it under Presentation.',
            'Press Add session.'
          ],
          list: [
            'Auto live, in the same dialog, sets what may go on screen by itself during this item: Use the setting (Settings → Bible & AI), Nothing, or your pick of Verses, Points, Applications, Quotes and Summaries. Rows that differ from the setting show a tag.',
            'Each row has Start, Edit and ×. Right-click a row for Duplicate, Move up and Move down.',
            'Drag rows to reorder them, or select one and press Alt+↑ or Alt+↓ (⌥↑ or ⌥↓ on Mac).',
            'Click the minister cell to type a name in place.',
            'Trigger sends a chosen slide live when the item starts. It is offered only for items with no Songs playlist. Once fired, the ◈ trigger tag dims; Reset triggers arms them all again.'
          ]
        },
        {
          h: 'Session types',
          p: 'The Type sets what the app does in that part of the service while Auto runs it. Each row shows its type as a tag.',
          list: [
            'Songs: follows the songs.',
            'Sermon, Scripture reading and Communion: watches for scripture.',
            'Prayer: catches prayer points.',
            'Announcements, Offering, Closing and Other: keeps time only.',
            'From the name: the type is read from the session name.'
          ]
        },
        {
          h: 'The countdown',
          p: 'Choose Countdown and set Hours, Minutes and Seconds, or choose Countdown to time and set a Target time. In the time fields, ↑ and ↓ change the value by 1, or by 10 with Shift held.',
          list: [
            'Start and Pause run the clock (Shift+S). Reset returns it to the time you set.',
            'Start on a row runs that item and sets the clock to its duration. Shift+N (Stage go next) starts the next item.',
            'Auto play starts the next item when the current one runs out.',
            'Allow overrun keeps the clock counting below zero, in red, when an item runs over. Off, the clock stops at 0:00.',
            'Use durations sets the clock to each item’s Duration. Off, an item runs until the next item’s Start time; an item without a start time, or the last one, still uses its duration.',
            'Trigger once fires each slide trigger only the first time its item starts.',
            'Dynamic adjustment: No adjustment, Compress remaining (shortens the items still to come so the service ends on time) or Shift all (moves every later start time).',
            'Compact shows only the clock, the item and what is next. Esc leaves it.',
            'Remote link copies the remote control address for a phone (see Web display and phone pages).'
          ]
        },
        {
          h: 'Timer on screens',
          p: 'Show timer, in Settings → Outputs → Timer, puts the countdown in the corner of every screen, and Timer on this screen, in Settings → Outputs → Screens, sets it for one screen (see Timer on a screen, in Scripture themes). For a countdown on a slide, choose Add timer in the slide editor; it has its own format, Show session name, Hide when timer is inactive, When timer ends and On overrun options.'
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
            'A Songs or Thanksgiving item stays open while the room is still singing, up to 20 minutes past its time. Everything after it then runs that much later.',
            'A sermon with a presentation stays open while its slides are still moving.',
            'While a presentation is followed, the Auto menu shows its name and the slide it is on.',
            'While Auto runs, transcription and Auto live stay on, and slide triggers do not fire.',
            'Stop running the service, in the Auto menu, hands everything back.'
          ],
          note: 'If starting shows “No songs found in this order of service”, the schedule’s playlist holds no song items. Name a playlist under Songs on the singing items.'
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
            'CAM turns the camera off. It is only open while the Recorder screen is showing or a take is running.',
            'If a device is missing, right-click the screen and choose Refresh devices.'
          ]
        },
        {
          h: 'Shift+R from any screen',
          p: 'Shift+R starts and stops recording from any screen: video, and audio too when audio-only recording is on. The camera opens for the take and closes after it. Change or turn off the key in Settings → Hotkeys (Start / stop recording).'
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
          p: 'Recordings are MP4 (H.264) where this computer can make them, and WebM otherwise. The format shows at the top right of each recorder.',
          list: [
            'Video bitrate, in Settings → Recorder, runs from 2 Mbps (small files) to 20 Mbps (archival). 6 Mbps is recommended.',
            'An hour of video takes about 2.7 GB at 6 Mbps, and about 9 GB at 20 Mbps.',
            'Audio is recorded at 48 kHz.'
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
            'To record sound only, turn on audio-only recording and use the Audio panel’s record button, or Shift+R.',
            'If the camera opens but its microphone does not, the video records without sound and the panel says so.',
            'Why is this happening? explains the likely cause, with Request access and Open permission settings.'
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
          p: 'Press Shift+A, or Assistant in the header. It opens beside the screen you are on. + starts a new conversation.'
        },
        {
          h: 'What it can do',
          p: 'What the app’s screens do: slides and songs, playlists, props, messages, themes, stage screens, outputs, the timer and schedules, scripture, transcription, recording, media, settings, imports, exports and backups.',
          list: [
            'Make a slide that says Welcome to church, in Sample Service.',
            'Create a prop with our logo in the top right corner.',
            'Create a schedule for Sunday: worship 20 minutes, announcements 5, sermon 40.',
            'Show “Wrap up in 5 minutes” to the band.',
            'Use the second microphone for transcription.',
            'Back up everything.'
          ],
          note: 'When it needs something you have not said, such as a file, which item, a size or a start time, it asks, and lists the choices.'
        },
        {
          h: 'Files',
          p: 'Press the paperclip, or drop files on the drawer.',
          list: [
            'Pictures, videos and audio go into the media library at once, ready to place.',
            'Presentations and documents wait until you ask for them to be imported. It asks which folder they go in, or which item they join.'
          ]
        },
        {
          h: 'What it asks first',
          list: [
            'Deleting, or removing or rewriting what is already there, shows a card naming exactly what goes, with Confirm and Cancel. Taking songs out of a playlist, replacing a slide’s words and restyling a theme are examples. Nothing happens until you press Confirm.',
            'Adding to something, or making something new, does not ask.',
            'Changing what the screens show happens when you ask for it, and shows the same card when you did not.',
            'Under each reply is a line for each thing it did. Open on a line shows what it made.'
          ]
        },
        {
          h: 'Keys and passwords',
          p: 'Do not type an API key, password or PIN into the assistant. One typed there is removed before anything is sent or kept, and the Settings page it belongs on opens. Purchases only open the checkout in your browser.'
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
          p: 'AutoSermon Cloud, when you are signed in, or your own key under Settings → AI providers. On AutoSermon Cloud each request uses AI credits. To turn it off, use Settings → AI providers → AI assistant.'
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
          p: 'These work from any screen unless noted. On a Mac, Shift is shown as ⇧.',
          list: [
            'Next slide: Space, → or PageDown. Presentation and Bible screens.',
            'Previous slide: Backspace, ← or PageUp. Presentation and Bible screens.',
            'Clear output: Shift+X. Every layer.',
            'Clear props: Shift+P.',
            'Clear messages: Shift+E.',
            'Clear slide layer: Shift+C. Leaves the background up.',
            'Clear media layer: Shift+M. Leaves the slide up.',
            'Blackout: Shift+B.',
            'Start / stop transcription: Shift+T.',
            'Auto live on / off: A.',
            'Start / stop recording: Shift+R.',
            'Start / pause stage timer: Shift+S.',
            'Stage go next: Shift+N. Starts the next schedule item.',
            'Quick timer: Shift+Space. Opens the Timer screen.',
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
            'Esc closes the dialog or panel on top.',
            'Shift+Enter sends the selected verse, search result or Detected card live on the Bible screen.',
            'Enter sends the selected verse in the chapter browser live, when Go live on Enter key is on.',
            'Enter on a Timer row starts that item. Alt+↑ and Alt+↓ (⌥↑ and ⌥↓ on Mac) move it.',
            'Ctrl+Enter (⌘Enter on Mac) saves the session dialog.',
            'Shortcuts do not fire while you are typing in a field, except Slide search and Settings.'
          ]
        },
        {
          h: 'Changing a shortcut',
          steps: [
            'Open Settings → Hotkeys, or press Edit shortcuts… in the keyboard shortcuts list (?).',
            'Press Set beside the action.',
            'Press the new key or keys. Esc cancels.'
          ],
          list: [
            'A key another action already uses is refused, with a message naming that action.',
            'The checkbox at the end of a row turns that shortcut off.',
            'Reset to defaults puts every key back.',
            'Screen commands, under Voice commands, lets spoken commands such as “next slide” and “clear screen” act while transcription runs. Off by default. A Bible reference said aloud needs no switch.'
          ]
        },
        {
          h: 'Song-section keys',
          p: 'On the Presentation screen, with a song open, one key sends the first slide of a section live: V for Verse, 1 to 4 for Verse 1 to 4, C for Chorus, B for Bridge, P for Pre-Chorus, T for Tag, I for Intro, E for Ending and O for Outro. Change them in Settings → Songs & lyrics.',
          note: 'A section key that is also a shortcut (A, by default) runs the shortcut instead.'
        },
        {
          h: 'The menu bar',
          list: [
            'File: New Playlist (Ctrl+Shift+N), New Item (Ctrl+N), Import… (Ctrl+O), Export… (Ctrl+Shift+E), Back Up… (Ctrl+Alt+B), Restore from Backup…, Settings… (Ctrl+,).',
            'Edit: Find Slide… (Ctrl+K).',
            'Output: Output On (Ctrl+Enter), Output Off, Clear Output (Ctrl+Shift+X), Blackout (Ctrl+Shift+B), Choose Display, Scripture Theme….',
            'Help: Keyboard Shortcuts (Ctrl+/), Documentation, Report an Issue, Check for Updates…, Open Log Folder.'
          ],
          note: 'On a Mac, use ⌘ for Ctrl and ⌥ for Alt. Settings… and Check for Updates… are in the AutoSermon menu there.'
        },
        {
          h: 'MIDI mappings',
          p: 'A MIDI pedal, pad or lighting desk can run the same actions as the keyboard, from any screen.',
          steps: [
            'Connect the controller and open Settings → MIDI. Press Refresh devices if it is not listed.',
            'Under Input, leave All inputs or pick the controller.',
            'Press Add mapping. A new row appears, its button reading Press a control….',
            'Press the pedal, pad or key you want to use. The button now names its channel and note or CC number.',
            'Choose the action from the list beside it.'
          ],
          list: [
            'Actions: Next slide, Previous slide, Clear output, Clear slide layer, Clear media layer, Clear props, Clear messages, Blackout on / off, Start timer, Pause timer, Reset timer, Stage go next, Start / stop transcription.',
            'Press a mapping’s button to teach it a different control. Remove deletes it.'
          ]
        },
        {
          h: 'Testing MIDI out',
          p: 'To check a cable and port, pick the Output device under MIDI device, set the Channel, Note and Velocity under Test note, and press Send test note.',
          note: 'If the page says MIDI is not available, or that access was refused, mappings will not work either. Reconnect the device, then press Retry or Refresh devices.'
        }
      ]
    },

    /* ------------------------------------------------------- backups and updates */
    {
      id: 'backups-updates',
      title: 'Backups, recovery and updates',
      crumb: 'Running a service / Backups, recovery and updates',
      lede: 'Keep a copy of your library, get deleted items back, and install new versions of AutoSermon.',
      sections: [
        {
          h: 'Backing up',
          steps: [
            'Choose File → Back Up… (Ctrl+Alt+B, or ⌘⌥B on Mac).',
            'Choose where to save it. The file is named with the date, such as AutoSermon-backup-2026-09-27.asbak.'
          ],
          list: [
            'Included: every item, playlist and folder, themes, text import templates, schedules, display layouts, media and its folders, and your settings.',
            'Not included: Bible translations, speech models, transcripts, recordings, your sign-in and API keys.'
          ],
          note: 'Keep a backup somewhere other than this computer, such as a USB drive or a cloud folder.'
        },
        {
          h: 'Restoring a backup',
          steps: [
            'Choose File → Restore from Backup….',
            'Pick the .asbak file.'
          ],
          p: 'The backup replaces the whole library and your settings, and empties Recovery. AutoSermon first saves the current library as a pre-restore backup in its library folder.',
          note: 'Restore only takes backups. For a service, item or theme file, use File → Import….'
        },
        {
          h: 'Exporting a service or item',
          p: 'File → Export… (Ctrl+Shift+E, or ⌘⇧E on Mac) saves the open playlist as a service file (.assvc), with its items, themes, media and the schedule that uses them. With no playlist open, it saves the open item (.asitem).',
          list: [
            'Right-click a playlist and choose Export playlist to export that one.',
            'Themes export from Settings → Themes (right-click, Export), and text import templates from Settings → Text import templates.',
            'On the other computer, File → Import… (Ctrl+O, or ⌘O on Mac) adds them as new copies. Nothing already there is replaced.'
          ]
        },
        {
          h: 'Deleted items',
          p: 'A deleted item, playlist or schedule goes to Settings → Recovery for 60 days, or as long as Keep deleted items for says.',
          list: [
            'Restore puts it back. A restored item returns to the playlists it was in.',
            'Delete permanently removes one for good. Empty recovery removes them all.'
          ]
        },
        {
          h: 'Installing an update',
          p: 'AutoSermon checks for a new version when it opens, and never downloads one by itself. When there is one, the header shows Update available.',
          steps: [
            'Click Update available to open What’s new, or open Settings → Version.',
            'Press Update and restart, or Later. Once an update has downloaded, the button reads Restart to update. In Settings → Version, press Download, then Install and restart.',
            'The header shows Downloading and a percentage, then the app closes and reopens on the new version.'
          ],
          note: 'Installing restarts the app, which stops transcription and blanks the screens. Install after the service.'
        },
        {
          h: 'Settings → Version',
          list: [
            'Current version and Platform show what is installed.',
            'Check for updates → Check now looks for a new version. Help → Check for Updates… (AutoSermon → Check for Updates… on Mac) does the same.',
            'Update status shows the result: Download when a new version is found, Install and restart once it has downloaded, and Try again after a failed check. Release notes opens What’s new.',
            'Update channel: Main, Beta or Nightly. Beta and Nightly get new versions sooner and are less stable. A change applies at once.',
            'App data folder → Open folder opens the folder that holds the library, recordings and logs.'
          ]
        },
        {
          h: 'Windows, Mac and Linux',
          list: [
            'Windows, Mac and the Linux AppImage replace themselves and reopen on the new version.',
            'If a Mac copy cannot replace itself, the button reads Download and opens the new version in your browser. Quit AutoSermon, open the download and drag AutoSermon into Applications.',
            'A copy from the Microsoft Store is updated by the Store. Settings → Version says so.',
            'A Microsoft Store copy keeps its data in the Store’s own folder for the app, which App data folder opens. Uninstalling deletes that folder, so use File → Back Up… first.'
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
            '“The speech engine is not installed…”: this model needs a Whisper engine. Press Get engine, or Locate engine to choose one already on this computer, or choose another model.',
            '“… Using local transcription instead.” (or cloud) means the chosen mode could not start and the other one did.'
          ]
        },
        {
          h: 'Transcription is slow or falls behind',
          p: '“Transcription is falling behind. Skipping audio to catch up.” means the model is too slow for this computer, and some speech is lost.',
          list: [
            'In Settings → Transcription, use the model marked Recommended.',
            'For Whisper models, Check speed says whether a model keeps up on this computer. Only just keeps up here and Too slow here are likely to fall behind during a service.',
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
            'Auto live must be on, in the Detected panel. A paraphrase goes up by itself only at or above the percentage beside it (85 by default).',
            'While Auto runs, nothing goes up over a song on the screens.',
            'The item’s Auto live, in the Timer, may be set to Nothing or leave out Verses.',
            'Settings → Bible & AI → General → Auto live sends must include Verses.',
            'A verse the followed presentation quotes goes up as that slide instead.'
          ]
        },
        {
          h: 'Songs are not followed',
          list: [
            'Songs are only followed while Auto is running. Check the header.',
            'The item’s type must be Songs or Thanksgiving. Check the tag on its Timer row and change the Type if it is wrong.',
            'The song must be in the playlist named under the item’s Songs. With none named, it must be in the service playlist, the first choice under Songs.',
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
          h: 'The browser display will not load on a phone',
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
            '“… does not share its schedule with this computer”: on that computer, add the address the message names under Settings → Network → Network sync → Peers. If Peers is not shown, set Sync mode to Master first.',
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
          p: '“The video recording is empty. Check the selected device.” means no picture or sound reached the file, so AutoSermon removed it.',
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
