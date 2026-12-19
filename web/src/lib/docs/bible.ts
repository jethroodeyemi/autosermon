import type { DocGroup } from '../content'

export const BIBLE: DocGroup = {
  name: 'Bible',
  items: [
    {
      id: 'verse-detection',
      title: 'Verse detection',
      crumb: 'Bible / Verse detection',
      lede: 'Find the verses a preacher reads as they are read, and choose whether they go on screen by themselves.',
      sections: [
        {
          h: 'What it detects',
          p: 'Detection reads the live transcript on this computer. It needs transcription running, but no internet, AI provider or paid plan.',
          list: [
            'References, however they are said: “John 3:16”, “Romans chapter 8 verse 28”, “second Timothy three sixteen”, “Psalm 102, 13th verse”.',
            'Ranges: “Matthew 5:3-12”, “verses 3 to 5”, “from verse three to five”.',
            'A reference split across sentences: “Zechariah chapter four. Verse six.”',
            'A passage read on: once a chapter is named, “verse five” or “now verse six” is placed in that chapter for about three minutes.',
            'A chapter on its own, such as “turn to Judges 4”: after a short wait for a verse number, it comes up as the chapter’s first verse, marked Held back. Auto live does not send it; click it to send it yourself.',
            'A misheard book name, when the chapter and verse were heard: the words read next decide the book.',
            'Passages quoted without a reference, when Paraphrase is on.'
          ],
          note: 'The same reference said again within two minutes updates its card rather than adding another.'
        },
        {
          h: 'The Detected panel',
          p: 'The Detected panel on the left of the Bible screen lists each find, newest first, with its confidence, the time, the verse and its version, and the words heard. The filters above it show All, Verses, Notes (AI notes) or ★ (starred).',
          list: [
            'Edge colours: green for a reference that was said, orange for a passage quoted without one, amber for a verse you starred from a search.',
            'Click a card to send it live. Shift-click selects it without sending; Shift+Enter then sends it.',
            'Each card has Go live, Add as slide and Open, which opens its chapter in the Bible tab. ☆ stars it.',
            'Right-click a card for Copy text, Show what was heard, Copy what was heard, Star, Compare translations and Mark as read.',
            'The ··· menu has Clear detected (the transcript stays), Export detected verses (a text file), Mark all as read and Bible & AI settings….'
          ]
        },
        {
          h: 'Auto live',
          p: 'With Auto live on, detected verses go to the screens without a click. Turn it on with the switch at the top of the Detected panel, or press A.',
          list: [
            'A reference that was said goes live at once.',
            'A quoted passage goes live only when its confidence reaches the percentage beside Auto live, 85 by default. Below that, it waits in the panel.',
            'The same reference is not sent again by itself within two minutes, unless it is named again after another went up.',
            'A chapter heard without its verse (Held back) is never sent by itself.',
            'A passage quoted in passing, with none of its chapter named in the last two minutes, as in a prayer or the notices, waits in the panel marked Held back.',
            'An item in the order of service can set what Auto live sends while it runs, such as only its songs, or nothing at all.',
            'Verses must be on under Auto live sends, in Settings → Bible & AI → General.',
            'A passage such as “Romans 8 verses 28 to 39” goes up as its first verse. As the reader reads, the next verse goes up, including past the end of the passage if they read on. See Scripture on screen.'
          ],
          note: 'Auto live starts off each time the app opens. Starting Auto turns it on; turned off while Auto runs, nothing goes up by itself, songs included.'
        },
        {
          h: 'Paraphrases',
          p: 'The Paraphrase switch in the Detected panel finds passages quoted without a reference. The percentage beside it is the lowest score that reaches the panel, 75 by default. Raise it if loose matches appear.',
          note: 'Quotes are matched against the translation in use. Set it to the one your preacher reads from.'
        },
        {
          h: 'Versions the preacher names',
          p: 'When the preacher names an installed version, such as “John 3:16 in the New Living Translation” or “the Amplified puts it this way”, it becomes the version in use. Verses found after that come in its words, and cards from the last two minutes change to it.',
          list: [
            'With Auto live on, the verse on the screens changes to the named version too. With Auto live off, the screens stay as they are.',
            'Turn it off with Switch to a version the preacher names, in Settings → Bible & AI → Detection, under Versions.'
          ]
        },
        {
          h: 'Detection settings',
          p: 'Settings → Bible & AI → Detection, under Paraphrase detection:',
          list: [
            'Enable: the same as the Paraphrase switch in the Detected panel.',
            'Match threshold: the lowest score for a quoted passage to reach the panel, 75 by default. The same number as the percentage beside Paraphrase.',
            'Strict matching: requires closer wording before a verse is suggested. On by default.',
            'Phrase length (min / max): how many words are checked together. 6, with no maximum (0), by default.',
            'Context lines: how many earlier transcript lines are checked with each new one, so a quote broken by a pause still matches. 3 by default.',
            'Switch to a version the preacher names, under Versions: on by default (see above).',
            'Show a passage one verse at a time, under Reading: on by default (see Scripture on screen).'
          ]
        },
        {
          h: 'General settings',
          p: 'Settings → Bible & AI → General:',
          list: [
            'Auto live sends: what Auto live may put on screen. Songs and Verses are on by default; Points, Applications, Quotes and Summaries are off until you turn them on. Turn off Songs to put song slides up by hand.',
            'Follow songs outside the session: while Auto runs, a session with no playlist of its own uses the songs of the rest of the service. Off by default: a session follows only the playlist and presentation it names in Timer, and one that names neither puts no song up. Verses and notes go up either way.',
            'Follow new detections: scrolls the Detected panel to each new find. Off by default.',
            'Add detections to the search history when found, or when sent live.',
            'Follow live verse in Bible tab: the chapter browser moves to whatever verse is live.',
            'Open Bible tab on go live: sending a detection by hand opens its chapter in the chapter browser.',
            'Go live on Enter key: Enter sends the selected verse in the chapter browser. With it off, use Shift+Enter.',
            'Hover preview on verse buttons: shows the verse text in a tooltip when you hover over a verse.',
            'Direct reference color and Paraphrase reference color: the edge colours in the Detected panel.',
            'Verse numbers: Superscript, Inline or Hidden, before each verse on the screens, a single verse too. Superscript by default.',
            'Show translation: the translation after the reference on the screens, such as John 3:16 (KJV). On by default. A licensed translation always shows its name.'
          ]
        }
      ]
    },
    {
      id: 'bible-screen',
      title: 'The Bible screen',
      crumb: 'Bible / The Bible screen',
      lede: 'Find any passage by reference or wording, read it in context and send it to the screens.',
      sections: [
        {
          h: 'Layout',
          p: 'Open Bible in the header. Detected verses are on the left with the live transcript below them, the Search and Bible tabs in the middle with the media dock below them, and the Program preview with the Audio, Messages, Props, Stage, Timer and Macros tabs on the right.',
          list: [
            'Starred translations get quick buttons on the tab row. The translation button beside them opens the full list.',
            'Settings → Features → Bible hides the whole screen if your church does not use it.'
          ]
        },
        {
          h: 'Searching',
          p: 'Type a reference or a phrase in the box at the bottom of the Search tab and press Enter or Search. Matching verses appear as cards, best first, with the matched words highlighted.',
          list: [
            'Offline matches references and words in the current translation, on this computer.',
            'Online also matches by meaning. With AI ranking on, your AI provider ranks the matches. It works on any plan; on AutoSermon Cloud it uses AI credits.',
            'Threshold hides results below that score, 80 by default, in both modes. With no matches, lower it or press Try online.',
            'An Offline results chip means the AI provider did not answer, so the results are not ranked. Needs an AI provider means none is set up; click it to open Settings → AI providers.',
            'Settings → Bible & AI → Search holds the same Mode and Threshold (as Match threshold), with AI ranking and AI ranking model.'
          ],
          code: '@NKJV              switch to NKJV\nJohn 3:16 NLT      search in NLT\nPro 4:20 NLT/MSG   compare NLT and MSG'
        },
        {
          h: 'Search history',
          p: 'Each search stays on the Search tab under Search history. Click a search to run it again; Clear empties the list. Turn off Update history, on the tab row, to keep only the latest search.'
        },
        {
          h: 'Chapter browser',
          p: 'The Bible tab shows a whole chapter. Type a reference such as John 3 or Psalm 23:1 and press Load, or use Browse Bible to pick a book, chapter and verse.',
          list: [
            'A short form or the start of a book’s name works too: Songs 2 opens Song of Solomon 2, ez 3 opens Ezra 3, and a book name alone opens its first chapter.',
            'Loading a verse, such as Revelation 22:11, puts it at the top of the list.',
            'Up and Down move between verses; Home and End jump to the first and last. While a verse is on the screens, the verse they reach goes live too, without Enter.',
            'With a verse on the screens, Space, → and PageDown send the next verse live, into the next chapter at the end; Backspace, ← and PageUp send the one before. With none up, they move through the chapter.',
            'Enter sends the selected verse live when Go live on Enter key is on. Shift+Enter always does.',
            'With Follow live verse in Bible tab on, the browser moves to whatever verse is live.'
          ]
        },
        {
          h: 'Verse cards',
          p: 'Click a card to send that verse live, or right-click it for the menu below. Search results also have ← Prev verse, Next verse → and Full chapter, to read around a result before sending it, and ☆ to star it.',
          list: [
            'Go live (Shift+Enter)',
            'Open in Bible tab, on search results',
            'Add as slide, which asks for the library folder, item and playlist',
            'Copy text',
            'Star, which also lists the verse under ★ in the Detected panel',
            'Compare translations'
          ]
        },
        {
          h: 'Compare translations',
          p: 'Right-click a verse and choose Compare translations, or search for two translations at once, such as Pro 4:20 NLT/MSG. It opens with your working translation and your starred ones; click a translation’s name to add or remove it.',
          list: [
            'Copy copies one translation; Copy all copies every one shown.',
            'Go live sends the verse in that translation without changing your working translation.'
          ]
        },
        {
          h: 'From anywhere in the app',
          p: 'Press Ctrl+K (⌘K on a Mac) and type a reference or a phrase. Verses appear under Scripture: Enter opens one in the chapter browser, Shift+Enter sends it live.'
        }
      ]
    },
    {
      id: 'translations',
      title: 'Translations',
      crumb: 'Bible / Translations',
      lede: 'Install, buy, import and choose the Bible translations AutoSermon reads from.',
      sections: [
        {
          h: 'The King James Version',
          p: 'The King James Version (KJV) is installed with AutoSermon.'
        },
        {
          h: 'The Bible translations window',
          p: 'Open it with Get more translations at the bottom of the translation list on the Bible screen, or Browse in Settings → Bible & AI → Translations. It has three tabs: Official, Third party and Import.'
        },
        {
          h: 'Installing a free translation',
          p: 'The Official tab lists public-domain translations, among them the American Standard Version (1901), American King James Version, Young’s Literal Translation, Darby, Webster’s Bible, Bible in Basic English, Geneva Bible (1599) and Jewish Publication Society (1917).',
          steps: [
            'On the Official tab, filter by language or search by name.',
            'Press Install. Once installed, the translation works offline.'
          ],
          note: 'To install from another source, paste its catalog URL on the Third party tab and press Add source. Check each source’s licence before use.'
        },
        {
          h: 'Buying a translation',
          p: 'The Official tab also lists translations sold through AutoSermon, such as the New International Version and the New King James Version, with their publisher. Not yet available means a translation is not on sale yet.',
          steps: [
            'Press Buy beside the translation. Sign in first if asked.',
            'Finish checkout in your browser.',
            'Back in AutoSermon, press Install on the translation.'
          ],
          note: 'Installing a bought translation needs you to be signed in to the account that bought it. Once installed, it works offline.'
        },
        {
          h: 'Importing your own files',
          p: 'On the Import tab, press Import files and pick one or more files. Each file becomes a translation named after it, so NIV.json installs as NIV; importing the same name again replaces it. A longer file name gives a short ID: Bible_English_NKJV.zip installs as NKJV, NewInternationalVersion.xml as NIV.',
          list: [
            'AutoSermon translation files (.asbible)',
            'USFM (.usfm, .sfm). Select every book file of a translation together: files picked from one folder become one translation, named after what their file names share. Footnotes, cross references and headings are left out.',
            'OSIS XML (.xml, .osis), in either verse form. The name and ID come from the file’s header when it has them.',
            'Zefania XML and OpenSong XML (.xml, .xmm), the Bibles other church programs use, in UTF-8 or ISO-8859-1.',
            'A .zip holding any of these files: each file in it is imported as if you had picked it.',
            'JSON Bibles laid out by book, chapter and verse (.json)',
            'CSV (.csv): Book, Chapter, Verse and Text columns, with or without a header row. Quote text that contains commas.',
            'Text files with one verse per line (.txt, .tsv, .vpl), written out or separated by tabs or |, as below'
          ],
          code: 'Genesis 1:1 In the beginning God created the heaven and the earth.\nGen|1|2|And the earth was without form, and void; ...\nGenesis,1,3,"And God said, Let there be light: and there was light."',
          note: 'Use only Bible files you have rights to.'
        },
        {
          h: 'Choosing the default',
          p: 'Detection, search, the chapter browser and Auto live use the default translation. Set it in Settings → Bible & AI → Translations, with Use as default translation in a translation’s Installed ▾ menu, or by picking a translation on the Bible screen.',
          list: [
            'Star up to five translations, in the list on the Bible screen or with Star this translation in the Installed ▾ menu, for quick buttons on the Bible screen.',
            'To show one verse in another translation without changing the default, use Compare translations and press Go live on that translation.'
          ]
        },
        {
          h: 'Removing a translation',
          p: 'Press Remove beside it in Settings → Bible & AI → Translations, or choose Remove in its Installed ▾ menu. Any translation can be removed, KJV included, except the last one installed. Removing the default makes another installed translation the default. Install KJV again from the Official tab to bring it back.'
        }
      ]
    },
    {
      id: 'ai-notes',
      title: 'AI notes',
      crumb: 'Bible / AI notes',
      lede: 'Short notes on the sermon, written from the live transcript by your AI provider, ready to send to the screens.',
      sections: [
        {
          h: 'Turning them on',
          p: 'AI notes need transcription running and an AI provider: AutoSermon Cloud when you are signed in, or your own in Settings → AI providers. On AutoSermon Cloud they use AI credits.',
          list: [
            'The AI notes switch in the Detected panel on the Bible screen.',
            'Enable AI notes on the AI notes tab, beside Library, on the Presentation screen.',
            'Settings → Bible & AI → AI notes → Enable AI notes.'
          ],
          note: 'Needs an AI provider beside the switch means none is set up. Click it to open Settings → AI providers.'
        },
        {
          h: 'Kinds of note',
          list: [
            'Point: the point being made, in one line.',
            'Quote: a line worth quoting, word for word.',
            'Application: what the congregation is asked to do.',
            'Summary: a recap of the last few minutes.'
          ]
        },
        {
          h: 'Where they appear',
          list: [
            'Bible screen: in the Detected panel, with the verses. The Notes filter shows notes only.',
            'Presentation screen: the AI notes tab on the left.',
            'Transcript: Highlight AI notes, on the ··· menu of the Live transcription panel, colours the words behind each note.',
            'Transcript history: each session keeps its notes.'
          ]
        },
        {
          h: 'Sending a note',
          list: [
            'Click a note in the Detected panel, or press its Go live. On the AI notes tab, press Send to output.',
            'Add as slide adds the note to an item, and asks which.',
            'Right-click a note for Copy text and Star.',
            'Held back marks a note Auto live will not send, such as an unfinished sentence. You can still send it yourself.'
          ],
          note: 'Notes appear on the screens in each screen’s AI notes theme, with their label, such as Key point. See Scripture and AI notes.'
        },
        {
          h: 'Auto live and notes',
          p: 'With Auto live on, notes of the kinds ticked under Auto live sends, in Settings → Bible & AI → General, go to the screens by themselves. None is ticked until you choose: Points, Applications, Quotes or Summaries. A verse on the screens is not replaced by a note.'
        },
        {
          h: 'Note guidance',
          p: 'Settings → Bible & AI → AI notes → Note guidance → Edit sets what the notes should capture, in your own words. It reads Recommended until you change it, and Custom after. Notes provider shows the AI provider that writes them; Change opens Settings → AI providers.'
        }
      ]
    },
    {
      id: 'scripture-on-screen',
      title: 'Scripture on screen',
      crumb: 'Bible / Scripture on screen',
      lede: 'Send verses to the screens, step through a passage, and control how long scripture stays up.',
      sections: [
        {
          h: 'Sending a verse live',
          p: 'Scripture reaches the screens only while Audience in the header is on. With it off, it shows only in the Program preview.',
          list: [
            'Click a card in the Detected panel, a search result, or a verse in the chapter browser.',
            'Or select one and press Shift+Enter. In the chapter browser, Enter works too.',
            'Press Ctrl+K, type a reference and press Shift+Enter.',
            'Press Go live on a translation in Compare translations.',
            'Turn on Auto live to let detected verses go up by themselves.'
          ],
          note: 'A passage goes up a verse at a time, from its first verse, so the words stay large. To send a passage as one screen, turn off Show a passage one verse at a time in Settings → Bible & AI → Detection, under Reading; the text then shrinks to fit the scripture theme’s text box while its Size is auto.'
        },
        {
          h: 'Moving through a passage',
          p: 'In the chapter browser, press Down to select the next verse and Enter to send it; once a verse is up, Down and Up send the verse they reach without Enter. With Follow live verse in Bible tab on, the browser is already on the live verse.',
          list: [
            'With Auto live on, the app follows the reader: the next verse goes up as they finish one verse or start the next, and a verse they skip to goes up when they read it. A passage that runs into the next chapter is followed into it. Nothing moves while the room sings.',
            'While a verse is up with Auto live on, “next verse”, “go on to verse 9”, “skip to verse 12”, “back to verse 3” or “go back one verse” from the pulpit is done at once.',
            'On search results, Prev verse and Next verse step the card; click it to send.',
            'Voice commands act on the live verse: “next verse”, “previous verse”, “next chapter”, “previous chapter”, “go to verse 5”. Turn on Screen commands in Settings → Hotkeys first.',
            'Requests from the room can suggest or carry out “next verse, please” from the pulpit.'
          ],
          note: 'On the Bible screen, Space, → and PageDown send the next verse live, and Backspace, ← and PageUp the one before; with no verse up they move the chapter browser’s selection.'
        },
        {
          h: 'How long a verse stays up',
          list: [
            'A verse you send stays until you clear it or show something else.',
            'A verse the app puts up by itself, through Auto live, a voice command or a request, comes down after Clear after, in Settings → Outputs → Screens: 120 seconds by default, 0 to never clear.',
            'While that verse is up, only another verse, something you choose, or its clear time replaces it. Song slides and AI notes wait.',
            'With Keep a verse up when asked on, “leave it up” restarts its clear time, up to Holds per verse (3 by default). Both are in Settings → Transcription → Advanced.'
          ]
        },
        {
          h: 'Taking a verse down',
          p: 'Clear slide (F2), beside Clear all above the Program preview, takes the verse down and leaves the background. Clear all (F1) takes everything down. See Screens for the other clears and blackout.'
        },
        {
          h: 'How scripture looks',
          p: 'Verses are set in a theme. Each screen’s look chooses the theme and the text boxes the verse and reference go in, such as a lower third on the livestream and full screen on the projector, in Settings → Outputs → Screens → Looks. Edit the theme in the theme editor. See Scripture and AI notes.'
        }
      ]
    }
  ]
}
