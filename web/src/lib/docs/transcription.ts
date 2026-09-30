import type { DocGroup } from '../content'

export const TRANSCRIPTION: DocGroup = {
  name: 'Transcription',
  items: [
    {
      id: 'transcription',
      title: 'How transcription works',
      crumb: 'Transcription / How transcription works',
      lede: 'Choose where the listening happens: on this computer, with a cloud provider, or on another AutoSermon computer on your network.',
      sections: [
        {
          h: 'Choose a mode',
          p: 'Settings → Transcription → Mode offers three choices. A change made while transcription is running applies the next time it starts.',
          list: [
            'Local: a speech model on this computer hears the room. No audio leaves the computer, and no internet is needed once the model is installed. This is the default.',
            'Cloud: the audio goes to a provider you choose, which sends back the words.',
            'Remote: the words come from a transcription server on your network. This computer’s microphone is not used.'
          ]
        },
        {
          h: 'Cloud providers',
          p: 'Pick a Provider and paste its API key. The key is stored encrypted and shared with Settings → AI providers. The provider bills you for what you use, and your own key works on any plan.',
          list: [
            'OpenAI',
            'Groq',
            'Google Gemini',
            'AutoSermon Cloud: coming soon. It will run on your AutoSermon account instead of a key, so it has no key field.'
          ]
        },
        {
          h: 'Remote: another AutoSermon',
          p: 'Remote takes the words from another computer running AutoSermon, which does the listening. This computer keeps its own transcript, verse detection and history from them.',
          steps: [
            'On the computer that listens, turn the server on in Settings → Network. Auto-start server when app opens keeps it on.',
            'On this computer, set Mode to Remote.',
            'In Server address, enter the other computer’s address and port as Settings → Network shows it there, for example 192.168.1.20:9876. Without a port, 9876 is used.',
            'Press Test. Reachable means that computer answered; Unreachable says what to turn on.'
          ],
          note: 'If the connection drops during a service, AutoSermon says so and reconnects on its own. A server that is not AutoSermon also works if it streams plain text, or JSON with a text field, over a WebSocket: enter its full URL, path included.'
        },
        {
          h: 'Recognition language',
          p: 'Set the language the sermon is preached in on the same page: English (US), English (UK), Spanish, French, German, Portuguese, Italian, Dutch, Indonesian, Korean or Chinese.',
          note: 'NVIDIA Nemotron + Parakeet hears English only. For any other language, Local runs Small or Base in its place, and the Local list says which. If neither is installed, install the one it names.'
        },
        {
          h: 'Microphone',
          p: 'The Microphone tab on Settings → Transcription sets what the app listens to.',
          list: [
            'Microphone: the input to use. If the names are missing, run the test once.',
            'Noise reduction: off by default. It can cut held notes, so leave it off for choirs.',
            'Sample rate: 16 kHz, 44.1 kHz or 48 kHz. 48 kHz matches most USB interfaces and is the default.',
            'Input level: press Test and speak to see the meter move.'
          ]
        },
        {
          h: 'If a mode cannot start',
          p: 'When Local or Cloud cannot start for a reason the other can solve, such as a model not installed or no API key, AutoSermon switches and says so in a message. Remote never switches: it stops with the reason, since it points at a server you chose.',
          list: [
            'Local falls back to Cloud.',
            'Cloud falls back to Local.',
            'If neither can start, the transcript panel shows the reason with Try again and Transcription settings.'
          ],
          note: 'A fallback to Cloud sends the audio to your cloud provider. If it must stay on this computer, install the speech model before the service.'
        }
      ]
    },
    {
      id: 'speech-models',
      title: 'Speech models',
      crumb: 'Transcription / Speech models',
      lede: 'Install the model Local mode listens with, and check that it keeps up on this computer.',
      sections: [
        {
          h: 'The models',
          p: 'Set Mode to Local on Settings → Transcription to see them. Recommended marks the model this computer should use; In use marks the one Local mode runs.',
          list: [
            'NVIDIA Nemotron + Parakeet (accurate, settles fast): the default. About 1.2 GB. Runs on the processor and hears English only; for another language, Small or Base runs instead.',
            'Small (accurate): about 465 MB. Hears every language on the list.',
            'Base (fast): about 141 MB. For computers where Small cannot keep up.'
          ]
        },
        {
          h: 'Install a model',
          p: 'A new install downloads the Recommended model by itself once setup is finished; its row shows the progress. Install another model here.',
          steps: [
            'Open Settings → Transcription and set Mode to Local.',
            'Press Install beside the model. The engine it needs downloads with it.',
            'When the download finishes, the model is selected. To change between installed models, press Use.'
          ],
          note: 'Install before the service: NVIDIA Nemotron + Parakeet is over a gigabyte, and one download runs at a time.'
        },
        {
          h: 'Remove a model',
          p: 'Press Remove beside an installed model, then Remove again to confirm. Its files are deleted and the space is freed; Install brings it back.',
          note: 'The model Local mode is set to, or runs, has no Remove. Choose another model first.'
        },
        {
          h: 'The Whisper engine',
          p: 'Base and Small need the Whisper engine, shown above the models. On Windows and Linux it downloads with your first Base or Small model, or press Get engine. NVIDIA Nemotron + Parakeet brings its own engine.',
          list: [
            'Ready · fast: installed and working.',
            'Ready · graphics card: installed and running on an NVIDIA graphics card.',
            'Ready · slow: an older engine. It works, about four times slower.',
            'Needed: no engine yet. Until there is one, Local falls back to Cloud.',
            'For Base and Small: you are using NVIDIA Nemotron + Parakeet, which does not need it.'
          ]
        },
        {
          h: 'Locate engine',
          p: 'Use Locate engine to choose a Whisper engine program already on the computer. Once one is set the button reads Change engine, and Clear forgets it. There is no download for a Mac: install the engine with Homebrew, then press Locate engine.',
          code: 'brew install whisper-cpp'
        },
        {
          h: 'Graphics cards',
          p: 'Only Base and Small can use a graphics card; NVIDIA Nemotron + Parakeet runs on the processor. On Windows with an NVIDIA graphics card and driver 527.41 or newer, the button reads Get engine · graphics card, a download of about two thirds of a gigabyte. AMD and Intel graphics are not supported. While the engine runs on the processor, a line under it says what this computer’s graphics can do.'
        },
        {
          h: 'Check speed',
          p: 'The speed check times Base or Small on 10 seconds of audio. It runs on its own after an install, or press Check speed; press it again after changing the engine or the computer. The verdict appears beside the model. It is not available for NVIDIA Nemotron + Parakeet.',
          list: [
            'Runs comfortably here: twice real time or faster.',
            'Keeps up here: at least 1.2 times real time.',
            'Only just keeps up here: likely to fall behind when the computer is busy.',
            'Too slow here: the model will lose words. Use a smaller model.'
          ]
        },
        {
          h: 'Which model to use',
          p: 'The Recommended badge follows these rules, in order.',
          list: [
            'English, with at least 6 GB of memory and 4 processor cores: NVIDIA Nemotron + Parakeet.',
            'Otherwise, the most accurate Whisper model that measured at 1.5 times real time or faster.',
            'Otherwise, Small when the Whisper engine runs on a graphics card.',
            'Otherwise, Small with at least 6 GB of memory and 4 processor cores, or Base.'
          ]
        }
      ]
    },
    {
      id: 'transcript',
      title: 'The transcript',
      crumb: 'Transcription / The transcript',
      lede: 'Start and stop listening, read and search what was said, and keep or export past services.',
      sections: [
        {
          h: 'Start and stop',
          p: 'The Live transcription panel sits on the right of the Presentation and Bible screens. Press Start, or Shift+T, and press Stop to end. Transcription carries on while you work on other screens.',
          note: 'While Auto runs the service, the button reads Controlled by Auto and transcription stays on.'
        },
        {
          h: 'Reading the transcript',
          p: 'Each line is a paragraph, with the time it began. A paragraph ends at a pause longer than the Silence timeout (8 seconds by default, on the Advanced tab) or after about 25 seconds of unbroken speech. Faded lines are still being refined.'
        },
        {
          h: 'Working with lines',
          list: [
            'Search transcript: shows only the lines with those words. Clear search brings back the rest.',
            'Auto-scroll: keeps the newest line in view.',
            '+ on a line, or Add as slide on its right-click menu: makes the line a slide and asks where to put it.',
            'Copy text on the right-click menu: copies the line.',
            'Search Bible for this on the right-click menu: searches the Bible screen for the line.'
          ]
        },
        {
          h: 'The options menu',
          p: 'The ··· button beside Start holds the panel’s options.',
          list: [
            'Noise reduction: the same switch as on the Microphone tab.',
            'Transcript: shows or hides the lines. Transcription carries on while they are hidden.',
            'Highlight detected verses: colours the words that produced a detected verse. On by default.',
            'Highlight AI notes: colours the words behind AI notes. Off by default.',
            '+ New session, Transcript history, Transcription settings and Bible & AI settings.'
          ]
        },
        {
          h: 'Sessions',
          p: 'A session is one service’s transcript, named by when it began, such as Service 2026-09-27 10:30. Stopping and starting again continues the same session. + New session closes it and clears the panel for the next service.'
        },
        {
          h: 'Transcript history',
          p: 'Every saved session is kept here, including the one in progress. Export saves a session in one of the formats below.',
          steps: [
            'Choose Transcript history on the ··· menu, or Open transcript history on the Advanced tab of Settings → Transcription.',
            'Pick a session to see its lines, the scripture detected and its AI notes.',
            'Press Export to save it, Recap slides to turn it into a presentation, or Delete to remove it.'
          ],
          list: [
            'Service summary (.md): outline, quotes, application, scripture and the transcript. Pro plan.',
            'Plain text (.txt)',
            'Subtitles (.srt)',
            'Data (.json)'
          ]
        },
        {
          h: 'Recap slides',
          p: 'Recap slides turns the selected session into a presentation: a title slide, the points from its AI notes, and a slide for each verse detected. It is saved as “<session name> recap” in the Presentations folder of the library, and a message says where it went. Pro plan.',
          note: 'A session with no AI notes and no detected verses has nothing to recap, and the app says so.'
        },
        {
          h: 'Keeping history',
          p: 'Keep transcript history is on by default, on the Advanced tab of Settings → Transcription. Retention keeps sessions for 90 days; older ones are removed when the app starts.',
          note: 'Turning Keep transcript history off stops saving sessions, and deletes the saved ones the next time the app starts.'
        }
      ]
    },
    {
      id: 'voice-requests',
      title: 'Requests from the room',
      crumb: 'Transcription / Requests from the room',
      lede: 'Let the app hear what the pulpit asks the media desk for, and offer it to you or carry it out.',
      sections: [
        {
          h: 'How it works',
          p: 'While transcription runs, AutoSermon listens for someone asking the desk for something: a passage, the next verse, a slide, a version. Each request writes a line on the rail above the transcript. Set it up under Settings → Transcription → Advanced → Requests from the room.'
        },
        {
          h: 'Ignore, Suggest or Act',
          list: [
            'Ignore: never listens for requests.',
            'Suggest: the default. Anything that would change the screens is offered on the rail; press Show to carry it out.',
            'Act: carries requests out, each with Undo for one minute. At most one screen change every six seconds; the rest arrive as offers.'
          ],
          note: 'In Act, three undos within two minutes switch requests back to Suggest for the rest of the session.'
        },
        {
          h: 'The rail',
          list: [
            'Did: carried out. Undo puts back what was there.',
            'Offer: waiting for you. Show carries it out.',
            'No: heard, but not done, with the reason, such as GNT is not installed.',
            '× dismisses a line. Hover over a line to see the words that were heard.'
          ]
        },
        {
          h: 'Scripture',
          p: 'On by default. It covers passages and moving within the passage on screen.',
          list: [
            '“Media, can you give us Zechariah 4:7”, “Psalm 126 verse 2 please”',
            '“The next verse, please”, “the previous verse”',
            '“Verse 24, sir”, “let’s start from verse 9”, “from the first verse”',
            '“Bring it back, please”, “can you project it again?”',
            '“Jeremiah 23:29, not 6”: a correction to a verse the app put up',
            '“Can we have that scripture?”: waits for the reference said shortly after'
          ],
          note: 'Follow a reader who says a bare verse number is off by default. On, “Verse 7” said alone moves within the passage on screen.'
        },
        {
          h: 'Slides, versions and holds',
          list: [
            'Slides (on): “next slide please”, “previous slide”, “first slide”. Moves only within the deck that is live.',
            'Translations (on): “switch to the King James”, “can we have it in the Amplified?”. Named with a passage, the version is for that reading; named alone, it changes the verse on screen and becomes the working translation.',
            'Keep a verse up when asked (on): “leave it up”, “don’t take it off”. “You can take it off now” lets it go. A verse the app put up is also kept up while the room is still reading it aloud.',
            'Times one verse may be held: 3 by default. Each hold adds one Clear after time from Settings → Outputs, or two minutes when that is off.',
            'Clear the screen when asked (off): “clear the screen”, “take the verse down”.'
          ]
        },
        {
          h: 'What counts as a request',
          p: 'A request must be put as one: addressed to the desk (media, technical, graphics, the booth or projectionist), asked (“can you give us”, “show us”), or ended with please or sir. Prayers, quoted speech and ordinary preaching are left alone.',
          note: 'A song asked of the choir or band is only noted on the rail. Start it yourself.'
        },
        {
          h: 'Voice commands',
          p: 'Separately, Settings → Hotkeys → Voice commands → Slide commands lets a short phrase said on its own act at once. It is off by default, and each command it carries out shows a message.',
          list: [
            '“next verse”, “previous verse”, “go to verse 5”',
            '“next chapter”, “previous chapter”',
            '“next slide”, “previous slide”',
            '“clear screen”, “blackout”'
          ]
        }
      ]
    }
  ]
}
