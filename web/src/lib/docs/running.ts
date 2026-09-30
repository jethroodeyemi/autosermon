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
          p: 'The Timer screen holds one schedule at a time: the running order for a service. Every change you make saves to it straight away.',
          list: [
            'Load schedule ▾ → Load schedule lists your saved schedules. Pick one to load it, or choose Start new schedule for an empty one.',
            'Save template saves a copy under a new name. The schedule you were working on stays loaded.',
            'Schedules lists every saved schedule with its length and when it was last changed, with Load and × (delete) beside each.',
            'Load schedule ▾ → Export schedule… saves the loaded schedule as a schedule file (.assched), for From file… on another computer.'
          ],
          note: 'A deleted schedule goes to Settings → Recovery, where Restore brings it back. If you delete the loaded schedule, the Timer is cleared too.'
        },
        {
          h: 'Getting a schedule in',
          p: 'You can also bring a running order in from elsewhere. The first four are under Load schedule ▾ → Load schedule.',
          list: [
            'From file… loads a schedule file (.assched), or the schedule in a service file (.assvc).',
            'From image (AI) reads a photo or screenshot of a printed run sheet. It works on every plan, on AutoSermon Cloud’s AI credits or with your own AI key.',
            'From network… finds other AutoSermon computers on your network and loads the schedule one of them has, as a new schedule. The one you had loaded stays in the list.',
            'Build one from a playlist makes a new schedule with one timed item per playlist item, named after the playlist with “(songs)” added. A playlist’s right-click menu has the same thing as Load into timer schedule.',
            'File → Import… with a run sheet (Word, PDF or text) makes a schedule for each service on the sheet. Import the song sheets in the same pick and each service gets its own playlist.'
          ],
          note: 'From network… only works if the other computer’s local server is running and this computer’s IP address is listed on it under Settings → Network → Network sync → Peers (the list shows once Sync mode is not Off). If it is not, the message names the address to add.'
        },
        {
          h: 'Adding items',
          steps: [
            'Press + Add session.',
            'Give the item a name under Session, for example Praise & Worship.',
            'Check the Type. It is read from the name, and you can change it if the guess is wrong.',
            'Set a Start time if the item has one. Leave it empty and the item follows the one before.',
            'Set the Duration in minutes and, if you like, the Minister.',
            'For a singing item, pick the playlist under Songs, or keep Service playlist (…), the list the rest of the service sings from. For a sermon with slides, pick it under Presentation.',
            'Service playlist is a playlist another item names; with none, the playlist holding the items’ triggers; with neither, the first playlist in the library.',
            'Press Add session.'
          ],
          list: [
            'Each row has Start, Edit and ×. Right-click a row for Duplicate, Move up and Move down.',
            'Drag rows to reorder them, or select one and press Alt+↑ or Alt+↓ (⌥↑ or ⌥↓ on Mac).',
            'Click the minister cell to type a name in place.',
            'Trigger sends a chosen slide live when the item starts. It is only offered for items with no Songs playlist. Once fired, the ◈ trigger tag dims; Reset triggers arms them all again.'
          ]
        },
        {
          h: 'Session types',
          p: 'The Type decides what the app does in that part of the service when it runs the service for you. Each row shows its type as a tag.',
          list: [
            'Songs and Thanksgiving: follows the songs.',
            'Sermon, Bible reading, Communion and Testimony: watches for scripture.',
            'Prayer: catches prayer points.',
            'Welcome, Offering, Special item, Closing and Nothing automatic: keeps time only.'
          ],
          note: 'Auto live in the same dialog sets what may go on screen by itself during this item: Use the setting (Settings → Bible & AI), Nothing, or your pick of Verses, Points, Applications, Quotes and Summaries. Rows that differ from the setting show a Nothing auto tag, or Auto: and the number of kinds allowed.'
        },
        {
          h: 'The countdown',
          p: 'Choose Countdown and set Hours, Minutes and Seconds, or choose Countdown to time and set a Target time. In the time fields, ↑ and ↓ change the value by 1, and by 10 with Shift held.',
          list: [
            'Start and Pause run the clock (Shift+S). Reset returns it to the time you set.',
            'Start on a row runs that item and sets the clock to its duration. Shift+N (Stage go next) starts the next item.',
            'The switches along the bottom are saved with the timer and apply whichever screen is open, on every screen that shows the timer.',
            'Auto play starts the next item when the current one runs out.',
            'Allow overrun keeps the clock counting below zero, in red, when an item runs over. Off, the clock stops at 0:00.',
            'Use durations sets the clock to each item’s Duration. Off, an item runs until the next item’s Start time; an item without a start time, or the last one, still uses its duration.',
            'Trigger once fires each slide trigger only the first time its item starts.',
            'Dynamic adjustment keeps the printed times true to the service: No adjustment, Compress remaining (shortens the items still to come so the service ends on time) or Shift all (moves every later start time). Start on a row adjusts for how late or early the item starts; Shift+N and auto play adjust for how long the last item overran.',
            'Compact shows only the clock, the item and what is next. Esc leaves it.',
            'Remote link copies an address for a phone on the same network. From it you can start, pause and reset the timer, move slides, clear the output and black out the screens.'
          ]
        },
        {
          h: 'Timer on screens',
          p: 'The countdown appears in the corner of a screen, with the running item’s name above it. It turns red when the item overruns.',
          list: [
            'Settings → Outputs → Timer → Show timer turns it on or off for every screen.',
            'Timer on this screen, in Settings → Outputs → Screens, overrides that for one screen.',
            'Set up four screens puts the timer on Stage and Back screen, and leaves it off Livestream and Audience.',
            'For a countdown slide, open a slide in the slide editor and choose Add timer. It has its own format, Show session name, Hide when timer is inactive, When timer ends and On overrun options.'
          ]
        },
        {
          h: 'Following the order of service',
          p: 'The Auto button in the header runs the loaded schedule for you. It follows the songs, puts up scripture and advances presentations from what it hears.',
          steps: [
            'Load the schedule on the Timer screen. Give the items start times: with them, the printed times move the service on. Without them, the app moves on from what it hears.',
            'Click Auto in the header and choose Start — followed by the schedule’s name.',
            'AutoSermon starts transcription, turns Auto live on and places the service at the item due now. The Auto button then shows the current item.'
          ],
          list: [
            'A Songs or Thanksgiving item stays open while the room is still singing, up to 20 minutes past its time. Everything after it then runs that much later.',
            'A sermon with a presentation stays open while its slides are still moving.',
            'While a presentation is followed, the Auto menu shows its name and the slide it is on.',
            'While Auto runs, transcription and Auto live are held on, and slide triggers do not fire.',
            'Choose Stop running the service in the Auto menu to hand everything back.'
          ],
          note: 'If starting shows “No songs found in this order of service”, the schedule’s playlist holds no song items, so no songs will be followed. Name a playlist under Songs on the singing items.'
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
          p: 'The Recorder screen has two recorders side by side. Video records a camera with a microphone mixed in. Audio records a microphone on its own.',
          note: 'The audio recorder is off until you turn it on: press Enable audio recording on the Recorder screen, or switch on Audio-only recording in Settings → Recorder.'
        },
        {
          h: 'Making a recording',
          steps: [
            'Open Recorder in the header.',
            'Pick the camera and the microphone to mix into the video at the top of the Video panel.',
            'Wait for READY and the camera preview.',
            'Press the round record button. The clock runs and REC shows over the preview.',
            'Press ▮▮ to pause and ▶ to carry on in the same file.',
            'Press the record button again to stop. A message gives the saved file’s path.'
          ],
          list: [
            'The Audio panel has its own microphone and record button, and Disable to turn it off again.',
            'CAM turns the camera off. It is only held open while the Recorder screen is showing or a take is running, so its light is off the rest of the service.',
            'If a device is missing, right-click the screen and choose Refresh devices.'
          ]
        },
        {
          h: 'Shift+R from any screen',
          p: 'Shift+R starts and stops recording from any screen. It records video, and audio as well when audio-only recording is on. The camera opens for the take and closes after it.',
          note: 'Change or turn off the key in Settings → Hotkeys (Start / stop recording).'
        },
        {
          h: 'Where files go',
          p: 'Recordings go to the recordings folder in AutoSermon’s data folder, video in a video folder and audio in an audio folder. Choose another place with Settings → Recorder → Output folder.',
          list: [
            'Right-click the Recorder screen and choose Open recordings folder to see them.',
            'Settings → Recorder → Recordings folder shows the free space, with Open folder beside it.'
          ]
        },
        {
          h: 'File names',
          p: 'Each file is named after the item shown as Current on the Timer when the take started, then the date and time. With no item, it uses the transcript’s title, and otherwise Service.',
          list: [
            'Spaces become hyphens. A second take in the same second gets -2 on the end.',
            'Settings → Recorder → File name chooses Session and time or Time only. Each option shows the name a take would get.'
          ],
          code: 'Sermon-2026-09-27_10-30-00.mp4'
        },
        {
          h: 'Format and quality',
          p: 'Recordings are MP4 (H.264) where this computer can make them, and WebM otherwise. The format is shown at the top right of each recorder.',
          list: [
            'Video bitrate, in Settings → Recorder, runs from 2 Mbps (small files) to 20 Mbps (archival). 6 Mbps is recommended.',
            'At 6 Mbps an hour of video takes about 2.7 GB; at 20 Mbps, about 9 GB.',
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
            'To record sound only, turn on audio-only recording and use the Audio panel’s record button. Shift+R starts it too.',
            'If the camera opens but its microphone does not, the video records without sound and the panel says so.',
            'Why is this happening? explains the likely cause, with Request access and Open permission settings.'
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
          p: 'These work from any screen unless noted. On a Mac the Shift keys are the same, shown as ⇧.',
          list: [
            'Next slide: Space. → and PageDown do the same. Presentation and Bible screens.',
            'Previous slide: Backspace. ← and PageUp do the same. Presentation and Bible screens.',
            'Clear output: Shift+X. Every layer.',
            'Clear props: Shift+P.',
            'Clear messages: Shift+E.',
            'Clear slide layer: Shift+C. Leaves the background up.',
            'Clear media layer: Shift+M. Leaves the slide up.',
            'Blackout: Shift+B.',
            'Start / stop transcription: Shift+T.',
            'Auto live on / off: A. The same as the Auto live switch in the Detected panel.',
            'Start / stop recording: Shift+R.',
            'Start / pause stage timer: Shift+S. Starts or pauses the countdown that is up; Stage go next moves to the next item.',
            'Stage go next: Shift+N. Starts the next schedule item.',
            'Quick timer: Shift+Space. Opens the Timer screen.',
            'Quick import: Shift+I. Paste text to make slides.',
            'Slide search: Ctrl+K (⌘K on Mac).',
            'Open AI assistant: Shift+A.',
            'Settings: Ctrl+, (⌘, on Mac).'
          ]
        },
        {
          h: 'Other keys',
          list: [
            'Esc closes the dialog or panel on top.',
            'Shift+Enter sends the selected verse, search result or Detected card live on the Bible screen.',
            'Enter sends the selected verse in the chapter browser live, when Go live on Enter key is on.',
            'Enter on a Timer row starts that item. Alt+↑ and Alt+↓ (⌥↑ and ⌥↓ on Mac) move it.',
            'Ctrl+Enter (⌘Enter on Mac) saves the session dialog.'
          ],
          note: 'Shortcuts do not fire while you are typing in a field, except Slide search and Settings. To see every key as it is set now, press ? or choose Help → Keyboard Shortcuts (Ctrl+/, or ⌘/ on Mac).'
        },
        {
          h: 'Changing a shortcut',
          steps: [
            'Open Settings → Hotkeys.',
            'Press Set beside the action.',
            'Press the new key or keys. Esc cancels.'
          ],
          list: [
            'A key another action already uses is refused, with a message naming that action.',
            'The checkbox at the end of a row turns that shortcut off.',
            'Reset to defaults puts every key back.'
          ],
          note: 'Under Voice commands, Screen commands lets every spoken command work while transcription runs: “next verse”, “previous verse”, “next chapter”, “go to verse 5”, “next slide”, “previous slide”, “clear screen” and “blackout”. It is off by default because they act on the live screens. A Bible reference said aloud is found by verse detection and needs no switch.'
        },
        {
          h: 'Song-section keys',
          p: 'On the Presentation screen, with a song open, one key sends the first slide of that section live.',
          list: [
            'V: Verse. 1 to 4: Verse 1 to Verse 4.',
            'C: Chorus. B: Bridge. P: Pre-Chorus. T: Tag.',
            'I: Intro. E: Ending. O: Outro.'
          ],
          note: 'Change them in Settings → Songs & lyrics: Set records a new key (Backspace sets Off), the checkbox turns one off, and Reset groups restores them. A section key that is also a shortcut (A, by default) runs the shortcut instead.'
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
            'Under Listen to, leave All inputs or pick the controller.',
            'Press Add mapping. A new row appears with its button reading Press a control….',
            'Press the pedal, pad or key you want to use. The button now names its channel and note or CC number.',
            'Choose the action from the list beside it.'
          ],
          list: [
            'Actions: Next slide, Previous slide, Clear output, Clear slide layer, Clear media layer, Clear props, Clear messages, Blackout on / off, Start timer, Pause timer, Reset timer, Stage go next, Start / stop transcription.',
            'Press the button of a mapping to teach it a different control. Remove deletes it.'
          ]
        },
        {
          h: 'Testing MIDI out',
          p: 'To check a cable and port, pick the Output device under MIDI device, set the Channel, Note and Velocity under Test note, and press Send test note.',
          note: 'If the page says MIDI is not available on this computer, or that MIDI access was refused, mappings will not work either. After reconnecting the device, press Retry or Refresh devices.'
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
            'Choose where to save it. The file is named with the date, for example AutoSermon-backup-2026-09-27.asbak.'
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
          p: 'The backup replaces the whole library and your settings, and empties Recovery. Before it does, AutoSermon saves a copy of the current library in its library folder as a pre-restore backup.',
          note: 'Restore only takes backups. For a service, item or theme file, use File → Import… instead.'
        },
        {
          h: 'Exporting a service or item',
          p: 'File → Export… (Ctrl+Shift+E, or ⌘⇧E on Mac) saves the open playlist as a service file (.assvc), with its items, themes, media and the schedule that uses them. With no playlist open, it saves the open item (.asitem).',
          list: [
            'Right-click a playlist and choose Export playlist to export that one.',
            'Themes export from Settings → Themes (right-click, Export), and text import templates from Settings → Text import templates.',
            'On the other computer, File → Import… (Ctrl+O, or ⌘O on Mac) adds them to the library as new copies. Nothing already there is replaced.'
          ]
        },
        {
          h: 'Deleted items',
          p: 'A deleted item, playlist or schedule goes to Settings → Recovery and stays there for 60 days, or for as long as Keep deleted items for says.',
          list: [
            'Restore puts it back. A restored item returns to the playlists it was in.',
            'Delete permanently removes one for good. Empty recovery removes them all.'
          ]
        },
        {
          h: 'Installing an update',
          p: 'AutoSermon checks for a new version shortly after it opens. It never downloads one by itself. When there is one, the header shows Update available.',
          steps: [
            'Click Update available to open What’s new, or open Settings → Version.',
            'Read the notes, then press Update and restart, or Later. In Settings → Version, press Download, then Install and restart when it has downloaded.',
            'The header shows Downloading and a percentage, then the app closes and reopens on the new version.'
          ],
          note: 'Installing restarts the app, which stops transcription and blanks the screens. If you are live, What’s new says so. Install after the service.'
        },
        {
          h: 'Settings → Version',
          list: [
            'Current version and Platform show what is installed.',
            'Check for updates → Check now looks for a new version. Help → Check for Updates… (AutoSermon → Check for Updates… on Mac) does the same.',
            'Update status shows the result, with the same buttons on Windows, Mac and Linux: Download when a new version is found, Install and restart once it has downloaded, and Try again after a failed check. Release notes opens What’s new.',
            'Update channel: Main, Beta or Nightly. Beta and Nightly get new versions sooner and are less stable. A change applies at once, and AutoSermon checks the new channel straight away.',
            'App data folder → Open folder opens the folder that holds the library, recordings and logs.'
          ]
        },
        {
          h: 'Windows, Mac and Linux',
          list: [
            'Windows and the Linux AppImage replace themselves and reopen on the new version.',
            'A Mac does the same. If a Mac copy cannot replace itself, the button reads Download instead: it opens the new version in your browser. Quit AutoSermon, open the download and drag AutoSermon into Applications.',
            'A copy from the Microsoft Store is kept up to date by the Store. Settings → Version says Updates are installed by the Microsoft Store.',
            'A copy from the Microsoft Store keeps its data in the Store’s own folder for the app, which Settings → Version → App data folder opens. Uninstalling it deletes that folder, so use File → Back Up… first.'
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
            '“The speech engine is not installed. Use Locate engine …”: this model needs a Whisper engine. Press Get engine, or Locate engine to choose one already on this computer, or choose another model.',
            '“Sign in to use AutoSermon Cloud transcription.”: sign in under Settings → Account, or switch Mode to Local.',
            '“… Using local transcription instead.” means the chosen mode could not start and the other one did.'
          ]
        },
        {
          h: 'Transcription is slow or falls behind',
          p: '“Transcription is falling behind. Skipping audio to catch up.” means the model is too slow for this computer, and some speech is being lost.',
          list: [
            'In Settings → Transcription, use the model marked Recommended.',
            'For Whisper models, Check speed says whether a model keeps up on this computer. Only just keeps up here and Too slow here are likely to fall behind during a service.',
            'If the page says This engine is outdated and slow, press Update engine.',
            'Close other heavy programs, such as video editors and streaming software, or switch Mode to Cloud.'
          ],
          note: '“The speech engine keeps stopping” means AutoSermon has fallen back to a slower way of running it. Stopping and starting transcription tries the engine again.'
        },
        {
          h: 'A verse is not detected or not shown',
          list: [
            'Read the transcript. If the reference was misheard, the microphone or the model is the problem, not detection.',
            'Check the Detected panel on the Bible screen. A verse found there but not shown was held back, not missed.',
            'Auto live must be on, in the Detected panel. A paraphrase goes up by itself only at or above the percentage beside it (85 by default).',
            'While Auto runs, nothing goes up over a song on the screens.',
            'The item’s Auto live, in the Timer, may be set to Nothing or leave out Verses.',
            'Settings → Bible & AI → General → Send live by itself must include Verses.',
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
            'If the Auto menu shows Held on, the service stays on the item you chose until its time is up. Choose Resume order of service to go back to the printed times now.'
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
            'When a monitor is unplugged, its output moves to the primary display and a message names it.'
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
            'Windows asks whether to allow AutoSermon on the network the first time the server starts. Allow it on private networks. If it was refused, allow AutoSermon in Windows Security → Firewall & network protection → Allow an app through firewall. On a Mac with the firewall on, allow incoming connections when asked.',
            '“Port … is already in use”: choose another Server port in Settings → Network, start the server again and use the new URL.',
            'A black page means nothing is live, or the screen it mirrors is off. Change Mirrors to pick the screen.',
            'The PIN in Settings → Network applies to the media upload page, not the display.'
          ]
        },
        {
          h: 'A schedule will not load from another computer',
          p: 'Load schedule ▾ → Load schedule → From network… on the Timer screen reads the schedule another AutoSermon computer has loaded.',
          list: [
            '“No other AutoSermon computers found on this network”: start the local server on the other computer in Settings → Network, and connect both computers to the same network.',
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
            '“Could not check for updates right now” or “Could not download the update”: check the internet connection, then press Try again in What’s new or Check now in Settings → Version.',
            '“Updates are not available for this installation”: download and install the current version from autosermon.app.',
            'A Microsoft Store copy updates through the Store, not from inside the app.'
          ]
        },
        {
          h: 'Logs and reporting a problem',
          p: 'Choose Help → Open Log Folder to see AutoSermon’s logs. The main log is main.log.',
          note: 'Help → Report an Issue opens autosermon.app/support. Include main.log and the time the problem happened.'
        }
      ]
    }
  ]
}
