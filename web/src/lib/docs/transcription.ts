import type { DocGroup } from '../content'

export const TRANSCRIPTION: DocGroup = {
  name: 'Transcription',
  items: [
    {
      id: 'transcription',
      title: 'How transcription works',
      crumb: 'Transcription / How transcription works',
      lede: 'Choose where the listening happens: on this computer, with a cloud provider, or on another computer on your network.',
      sections: [
        {
          h: 'Choose a mode',
          p: 'Set Mode in Settings → Transcription. A change made while transcription is running applies the next time it starts.',
          list: [
            'Local, the default: a speech model on this computer listens. No audio leaves the computer, and no internet is needed once the model is installed.',
            'Cloud: the audio goes to a provider you choose, which sends back the words.',
            'Remote: the words come from a transcription server on your network, such as another AutoSermon. This computer’s microphone is not used.'
          ]
        },
        {
          h: 'Cloud providers',
          p: 'Pick a Provider and paste its API key: OpenAI, Groq or Google Gemini. The key is the same one Settings → AI providers uses. The provider bills you for what you use, on any AutoSermon plan.'
        },
        {
          h: 'Remote: another AutoSermon',
          p: 'Another computer running AutoSermon does the listening. This computer keeps its own transcript, verse detection and history.',
          steps: [
            'On the computer that listens, press Start server in Settings → Network. Turn on Start with AutoSermon to keep it on.',
            'On this computer, set Mode to Remote.',
            'In Server address, enter the other computer’s address and port as its Settings → Network shows them, for example 192.168.1.20:9876. Without a port, 9876 is used.',
            'Press Test. Reachable means that computer answered; Unreachable says what to turn on.'
          ],
          note: 'Any server that streams plain text, or JSON with a text field, over a WebSocket also works: enter its full URL, path included.'
        },
        {
          h: 'Language',
          p: 'Set the language of the sermon on the same page: English (US), English (UK), Spanish, Portuguese, French, German, Italian, Dutch, Polish, Romanian, Russian, Korean, Chinese (Mandarin), Japanese, Vietnamese, Indonesian, Filipino or Swahili. Bible references, quoted verses and “next verse” are then heard in that language.',
          note: 'The default translation changes with it: to one you have in that language, or the free one, which downloads. Verses are found by its words, and shown with its own book names. No free Indonesian translation is available; import one.'
        },
        {
          h: 'Microphone',
          p: 'Settings → Transcription also has the microphone, Noise reduction (off by default) and the Input level, shown when you press Test. See Audio setup.'
        },
        {
          h: 'If a mode cannot start',
          p: 'When Local or Cloud cannot start for a reason the other can solve, such as a model not installed or no API key, AutoSermon uses the other and says so. Remote stops and gives the reason. If transcription cannot start at all, the Live transcription panel says why, with Try again and Transcription settings.',
          note: 'Using Cloud in place of Local sends the audio to your cloud provider. If it must stay on this computer, install the speech model before the service.'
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
            'NVIDIA Nemotron + Parakeet (fast, accurate): the default. About 1.2 GB. English only.',
            'NVIDIA Nemotron 160 ms + Parakeet (fastest): words, and so Bible references, reach the screen about a fifth of a second sooner. For strong computers: it uses about two and a half times the processor. With the default installed it adds about 660 MB. English only.',
            'NVIDIA Nemotron 3.5 + Parakeet (multilingual): about 1.3 GB. Every language on the list but Indonesian, Filipino and Swahili. Chinese, Japanese, Korean and Vietnamese are heard less accurately than the others.',
            'Small (accurate): about 465 MB. Every language on the list. Windows and Linux.',
            'Base (fast): about 141 MB. For computers where Small cannot keep up.'
          ],
          note: 'Needs a faster computer beside NVIDIA Nemotron 160 ms + Parakeet means this computer has fewer than 12 logical processors (Task Manager → Performance → CPU). If transcription falls behind during a service, AutoSermon says so once; choose NVIDIA Nemotron + Parakeet. The models are by NVIDIA: Parakeet TDT v2 and v3 under CC BY 4.0, Nemotron 3.5 under OpenMDW 1.1.'
        },
        {
          h: 'Install a model',
          steps: [
            'Open Settings → Transcription and set Mode to Local.',
            'Press Install beside the model.',
            'When it finishes, the model is selected. To switch between installed models, press Use.'
          ],
          note: 'Install before the service. One model installs at a time, and the NVIDIA models are over a gigabyte.'
        },
        {
          h: 'Remove a model',
          p: 'Press Remove beside an installed model, then Remove again to confirm.',
          note: 'The model Local mode is set to, or is running, has no Remove. Choose another model first.'
        },
        {
          h: 'The speech engine',
          p: 'Base and Small need the speech engine, the row above the models. On Windows and Linux, installing Base or Small gets it too; Get engine gets it on its own.',
          list: [
            'Ready · fast: installed and working.',
            'Ready · graphics card: running on the graphics card.',
            'Ready · slow: an older engine, about four times slower. Update engine replaces it.',
            'Needed: no engine yet. Until there is one, Local uses Cloud.',
            'For Base and Small: you are using an NVIDIA model, which does not need it.'
          ]
        },
        {
          h: 'Locate engine',
          p: 'Locate engine picks a speech engine program already on the computer. Once one is set, the button reads Change engine, and Clear forgets it. On a Mac, install the engine with Homebrew, then press Locate engine.',
          code: 'brew install whisper.cpp'
        },
        {
          h: 'Graphics cards',
          p: 'Only Base and Small can use a graphics card. On Windows with an NVIDIA graphics card and driver 527.41 or newer, the button reads Get engine · graphics card. AMD and Intel graphics are not supported.'
        },
        {
          h: 'Check speed',
          p: 'Check speed times an installed Base or Small model on 10 seconds of audio, and shows the verdict beside it. Press it again after changing the engine or the computer. It is not offered for the NVIDIA models.',
          list: [
            'Fast: twice real time or faster.',
            'Fast enough: at least 1.2 times real time.',
            'Barely fast enough: likely to fall behind when the computer is busy.',
            'Too slow: the model will lose words. Use a smaller model.'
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
          p: 'The Live transcription panel is at the bottom left of the Bible screen; drag the line above it to resize it. Press Start (Shift+T) to listen, and Stop to end. The clock beside it shows how long it has been listening. Transcription carries on while you work on other screens.',
          note: 'While Auto runs the service, the button is disabled and transcription stays on.'
        },
        {
          h: 'Reading the transcript',
          p: 'Each line is a paragraph, with the time it began. A paragraph ends at a pause of 8 seconds, or after about 25 seconds of unbroken speech. A faded line may still change.'
        },
        {
          h: 'Working with lines',
          list: [
            'Search transcript: shows only the lines with those words. × beside it clears the search.',
            'Auto-scroll: keeps the newest line in view.',
            '+ on a line, or Add as slide on its right-click menu: makes the line a slide and asks where to put it.',
            'Copy text on the right-click menu: copies the line.',
            'Search Bible for this on the right-click menu: searches the Bible screen for the line.'
          ]
        },
        {
          h: 'The options menu',
          p: 'The ··· button beside Start:',
          list: [
            'Noise reduction: the same switch as in Settings → Transcription.',
            'Transcript, under Display options: shows or hides the lines. Transcription carries on while they are hidden.',
            'Highlight detected verses: colors the words that produced a detected verse. On by default.',
            'Highlight AI notes: colors the words behind AI notes. Off by default.',
            '+ New session, Transcript history, Transcription settings and Bible & AI settings.'
          ]
        },
        {
          h: 'Sessions',
          p: 'A session is one service’s transcript, named by when it began, such as Service 2026-09-27 10:30. Stopping and starting again continues the same session. + New session closes it and clears the panel for the next service.'
        },
        {
          h: 'Transcript history',
          p: 'Every saved session, including the one in progress.',
          steps: [
            'Choose Transcript history on the ··· menu.',
            'Pick a session to see its lines, the scripture detected and its AI notes.',
            'Press Export ▾ to save it, Recap slides to turn it into a presentation, or Delete to remove it.'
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
          p: 'Recap slides turns the selected session into a presentation: a title slide, the points from its AI notes, and a slide for each detected verse. It is saved as “<session name> recap” in the Presentations folder. On AutoSermon Cloud it needs Pro; with your own AI provider it works on any plan.',
          note: 'A session with no AI notes and no detected verses has nothing to recap.'
        },
        {
          h: 'Keeping history',
          p: 'Keep transcripts, in Settings → Transcription, sets how long sessions are saved: 90 days by default.',
          note: 'A shorter time deletes the sessions older than that, and Never deletes them all. It asks first.'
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
          p: 'While transcription runs, AutoSermon listens for someone asking the desk for something: a passage, the next verse, a slide, a version. Each request adds a line to the rail: above the transcript on the Bible screen, and under the library on the Presentation screen. Set it in Settings → Transcription → Requests from the room.'
        },
        {
          h: 'Ignore, Suggest or Act',
          p: 'Requests from the room is one of:',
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
          p: 'Passages, and moving within the passage on screen.',
          list: [
            '“Media, can you give us Zechariah 4:7”, “Psalm 126 verse 2 please”',
            '“The next verse, please”, “the previous verse”',
            '“Verse 24, sir”, “let’s start from verse 9”, “from the first verse”',
            '“Bring it back, please”, “can you project it again?”',
            '“Jeremiah 23:29, not 6”: a correction to a verse the app put up',
            '“Can we have that scripture?”: waits for the reference said shortly after'
          ],
          note: '“Verse 7” said alone is not taken as a request: it is usually the reader.'
        },
        {
          h: 'Slides, versions and holds',
          list: [
            'Slides: “next slide please”, “previous slide”, “first slide”. Moves only within the deck that is live.',
            'Translations: “switch to the King James”, “can we have it in the Amplified?”. Named with a passage, the version is for that reading; named alone, it changes the verse on screen and becomes the working translation.',
            'Holds: “leave it up”, “don’t take it off”. “You can take it off now” lets it go. A verse the app put up is also kept up while the room is still reading it aloud. A hold restarts the Clear after time from Settings → Outputs, or two minutes when that is off, up to three times for a verse.'
          ]
        },
        {
          h: 'Songs',
          p: 'A song asked of the choir or band is not started. When the song is in the library, its line on the rail has Open, which opens it on the Presentation screen.'
        },
        {
          h: 'What counts as a request',
          p: 'A request is addressed to the desk (media, technical, graphics, the booth or projectionist), asked (“can you give us”, “show us”), or ended with please or sir. Prayers, quoted speech and ordinary preaching are ignored.'
        },
        {
          h: 'Voice commands',
          p: 'Separately, Screen commands, under Voice commands in Settings → Hotkeys, makes a short phrase said on its own act at once while transcription is running. It is off by default, and each command shows a message when it acts.',
          list: [
            '“next verse”, “previous verse”, “go to verse 5”',
            '“next chapter”, “previous chapter”',
            '“next slide”, “previous slide”',
            '“clear screen”'
          ]
        }
      ]
    }
  ]
}
