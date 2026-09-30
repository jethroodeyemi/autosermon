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
          p: 'Detection reads the live transcript on this computer. It needs transcription running, and no internet, AI key or paid plan.',
          list: [
            'References said aloud, written or spoken: “John 3:16”, “Romans chapter 8 verse 28”, “second Timothy three sixteen”, “Psalm 102, 13th verse”.',
            'Ranges: “Matthew 5:3-12”, “verses 3 to 5”, “from verse three to five”.',
            'A reference split across sentences: “Zechariah chapter four. Verse six.”',
            'A passage read on: once a chapter is named, “verse five” or “now verse six” is placed in that chapter for about three minutes.',
            'A chapter on its own, such as “turn to Judges 4”: after a short wait for a verse number, it comes up as the chapter’s first verse.',
            'A misheard book name: when the chapter and verse were heard, the words read next decide which book was meant.',
            'Passages quoted without a reference, when Paraphrase is on.'
          ],
          note: 'The same reference said again within two minutes updates its card rather than adding another.'
        },
        {
          h: 'The Detected list',
          p: 'The Detected panel on the left of the Bible screen lists each find, newest first, with its confidence, the time and the words that were heard. The filters above it show All, Verses, Notes (AI notes) or ★ (starred).',
          list: [
            'A green edge is a reference that was said, orange is a passage quoted without one, and amber is a verse you starred from a search.',
            'Click a card to send it live. Shift-click selects it without sending; Shift+Enter then sends it.',
            'Each card has Go live, Add as slide and Open, which opens its chapter in the chapter browser.',
            'Right-click a card for Copy text, Show what was heard, Star, Compare translations and Mark as read.',
            'The ··· menu clears the list, exports the detected verses as a text file, or marks everything read. Clearing keeps the transcript.'
          ]
        },
        {
          h: 'Auto live',
          p: 'With Auto live on, detected verses go to the screens without a click. Turn it on with the switch at the top of the Detected panel, or press A.',
          list: [
            'A reference that was said goes live straight away.',
            'A quoted passage goes live only when its confidence reaches the percentage beside Auto live, 85 by default. Below that it waits in the list for you.',
            'The same reference is not sent again by itself within two minutes.',
            'During a singing item in the order of service, nothing goes up by itself unless that item allows it.',
            'Verses must be on under Send live by itself in Settings → Bible & AI → General.'
          ],
          note: 'Auto live starts off each time the app opens. While Auto runs the service it stays on; stop Auto to turn it off.'
        },
        {
          h: 'Paraphrases',
          p: 'The Paraphrase switch in the Detected panel finds passages quoted without a reference. The percentage beside it is the lowest score that reaches the list, 75 by default. Raise it if loose matches appear.',
          note: 'Quotes are matched against the wording of the version in use, so set it to the version your preacher reads from.'
        },
        {
          h: 'Versions the preacher names',
          p: 'When the preacher names a version you have installed, such as “turn to John 3:16 in the New Living Translation” or “the Amplified puts it this way”, it becomes the version in use, as if you had picked it. Verses found after that come in its words, and cards from the last two minutes change to it.',
          list: [
            'With Auto live on, the verse on the screens changes to the named version too, and still comes down when it would have. With Auto live off, the screens stay as you left them.',
            'Only installed versions are followed. Everyday words such as “the message this morning”, “the good news” or “on the web” do not switch anything.',
            'Turn it off with Switch to a version the preacher names, in Settings → Bible & AI → Detection, under Versions.'
          ]
        },
        {
          h: 'Detection settings',
          p: 'Settings → Bible & AI → Detection, under Paraphrase detection. Detection runs on this computer and never uses an AI provider.',
          list: [
            'Enable: the same as the Paraphrase switch in the Detected panel.',
            'Match threshold: the lowest score for a quoted passage to reach the list, 75 by default. It is the same number as the percentage beside Paraphrase.',
            'Strict matching: requires closer wording before a verse is suggested. On by default.',
            'Chunk words (min / max): how many words are checked together. 6, with no maximum, by default.',
            'Context lines: how many earlier transcript lines are checked with each new one, so a quote broken by a pause still matches. 3 by default.',
            'Switch to a version the preacher names, under Versions: see Versions the preacher names above. On by default.'
          ]
        },
        {
          h: 'What happens around detections',
          p: 'Settings → Bible & AI → General:',
          list: [
            'Send live by itself: what Auto live may put on screen. Verses, Points, Applications and Quotes are on by default; Summaries are off.',
            'Follow new detections: scrolls the Detected list to each new find.',
            'Add detections to the search history when found, or when sent live: copies them into the Search tab.',
            'Follow live verse in Bible tab: the chapter browser opens the chapter of whatever verse is live.',
            'Open Bible tab on go live: sending a detection by hand opens its chapter in the chapter browser.',
            'Go live on Enter key: Enter sends the selected verse in the chapter browser. With it off, use Shift+Enter.',
            'Hover preview on verse buttons: shows the verse text when you hover.',
            'Direct reference color and Paraphrase reference color: the edge colours in the Detected list.'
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
          p: 'Open Bible in the top bar. Detected verses run down the left, the Search and Bible tabs fill the middle with the media library below them, and the right-hand rail holds the Program preview and the live transcript.',
          list: [
            'Starred translations get quick buttons on the tab row. The translation button beside them opens the full list, and Scripture theme beside that opens the scripture theme editor.',
            'Update history, on the Search tab, keeps every search. Turn it off to keep only the latest.',
            'Settings → Features hides the whole screen if your church does not use it.'
          ]
        },
        {
          h: 'Searching',
          p: 'The Search tab holds your search history. Type a reference or a phrase in the box at the bottom and press Enter. Matching verses appear as cards, best first, with the matched words highlighted.',
          list: [
            'Offline matches references and words in the current translation, on this computer.',
            'Online also matches by meaning. With AI ranking on, your AI provider ranks those matches: AutoSermon Cloud when signed in, or your own key in Settings → AI providers. It works on any plan.',
            'Threshold hides results below that score, 80 by default, in both modes. With no matches, lower it or press Try online.',
            'An Offline results chip means the AI provider could not be reached, so the results are not AI-ranked.',
            'Settings → Bible & AI → Search holds the same Mode and Threshold (as Match threshold), with AI ranking and AI ranking model.'
          ],
          code: '@NKJV              switch to NKJV\nJohn 3:16 NLT      search in NLT\nPro 4:20 NLT/MSG   compare NLT and MSG'
        },
        {
          h: 'Chapter browser',
          p: 'The Bible tab shows a whole chapter. Type a reference such as John 3 or Psalm 23:1 and press Load, or use Browse Bible to pick a book, chapter and verse.',
          list: [
            'Up and Down move between verses; Home and End jump to the first and last.',
            'Enter sends the selected verse live when Go live on Enter key is on. Shift+Enter always does.',
            'With Follow live verse in Bible tab on, the browser moves to whatever verse is live.'
          ]
        },
        {
          h: 'Verse cards',
          p: 'Click a card to send that verse live, or right-click it for the menu below. Search results also have Prev verse, Next verse and Full chapter, for reading around a result before you send it.',
          list: [
            'Go live (Shift+Enter)',
            'Open in Bible tab, on search results',
            'Add as slide, which asks for the service item, folder and playlist',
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
          p: 'Press Ctrl+K (Cmd+K on a Mac) and type a reference or a phrase. Verses appear under Scripture: Enter opens one in the chapter browser, Shift+Enter sends it live.'
        }
      ]
    },
    {
      id: 'translations',
      title: 'Translations',
      crumb: 'Bible / Translations',
      lede: 'Install, import and choose the Bible translations AutoSermon reads from.',
      sections: [
        {
          h: 'The King James Version',
          p: 'AutoSermon comes with the King James Version installed, so scripture works offline from the first launch.'
        },
        {
          h: 'Installing from the catalogue',
          p: 'The catalogue lists public-domain translations: American Standard Version (1901), American King James Version, Young’s Literal Translation, Darby, Webster’s Bible, Bible in Basic English, Geneva Bible (1599) and Jewish Publication Society (1917).',
          steps: [
            'On the Bible screen, open the translation button and choose Get more translations. Or go to Settings → Bible & AI → Translations and press Browse.',
            'On Official translations, filter by language or search by name.',
            'Press Install. The download needs the internet; after that the translation works offline.'
          ],
          note: 'On the Third party tab, paste a catalogue URL and press Add source to install translations from another source.'
        },
        {
          h: 'Importing your own files',
          p: 'On Get more translations, press Import files and pick one or more files. Each file becomes a translation named after it, so NIV.json installs as NIV; importing the same name again replaces it.',
          list: [
            'AutoSermon translation files (.asbible)',
            'USFM (.usfm, .sfm). Select every book file of a translation together: the files picked from one folder become one translation, named after what their file names share. Footnotes, cross references and headings are left out.',
            'OSIS XML (.xml, .osis), in either verse form. The translation takes its name and ID from the file’s header when it has them.',
            'JSON Bibles laid out by book, chapter and verse (.json)',
            'CSV (.csv): Book, Chapter, Verse and Text columns, with or without a header row. Text with commas in it can be quoted.',
            'Text files with one verse per line (.txt, .tsv, .vpl), written out or separated by tabs or |, as below'
          ],
          code: 'Genesis 1:1 In the beginning God created the heaven and the earth.\nGen|1|2|And the earth was without form, and void; ...\nGenesis,1,3,"And God said, Let there be light: and there was light."',
          note: 'You are responsible for having the right to use any translation you import or install from a third-party source.'
        },
        {
          h: 'Choosing the default',
          p: 'The default translation is the one detection, search, the chapter browser and Auto live use. Set it in Settings → Bible & AI → Translations, or pick a translation on the Bible screen: choosing one there changes the default for the whole app.',
          list: [
            'Star up to five translations in the picker to give them quick buttons on the Bible screen.',
            'To show one verse in another translation without changing the default, use Compare translations and press Go live on that translation.',
            'Requests from the room, in Settings → Transcription → Advanced, can suggest or carry out “in the Amplified” from the pulpit when that translation is installed.',
            'Remove a translation in Settings → Bible & AI → Translations, or with Remove in its Installed ▾ menu. Any translation can be removed, the King James Version included, except your only one. Removing the default makes the King James Version the default, or another installed translation. Install the King James Version again from the catalogue to bring it back.'
          ]
        }
      ]
    },
    {
      id: 'scripture-on-screen',
      title: 'Scripture on screen',
      crumb: 'Bible / Scripture on screen',
      lede: 'Send verses to the screens, step through a passage, and control how long scripture stays up and how it looks.',
      sections: [
        {
          h: 'Sending a verse live',
          p: 'Scripture reaches the screens only while the top bar reads Output on. With Output off it shows in the Program preview alone.',
          list: [
            'Click a card in the Detected panel, a search result, or a verse in the chapter browser.',
            'Select a search result, a verse in the chapter browser or a card in the Detected panel and press Shift+Enter. In the chapter browser, Enter works too.',
            'Press Ctrl+K, type a reference and press Shift+Enter.',
            'Press Go live on a translation in Compare translations.',
            'Turn on Auto live to let detected verses go up by themselves.'
          ],
          note: 'A passage goes up as one screen. When the theme’s Size is Auto, the text shrinks to fit its box.'
        },
        {
          h: 'Moving through a passage',
          p: 'In the chapter browser, press Down to select the next verse and Enter to send it. With Follow live verse in Bible tab on, the browser is already on the verse that is live.',
          list: [
            'On search results, Prev verse and Next verse step the card; click it to send.',
            'Voice commands act on the verse that is live: “next verse”, “previous verse”, “next chapter”, “previous chapter”, “go to verse 5”. Turn on Screen commands in Settings → Hotkeys first.',
            'Requests from the room, in Settings → Transcription → Advanced, can suggest or carry out “next verse, please” from the pulpit.'
          ],
          note: 'Space and Backspace step through slides, not verses.'
        },
        {
          h: 'How long a verse stays up',
          list: [
            'A verse you send stays until you clear it or something else is shown.',
            'A verse the app puts up by itself, through Auto live, a voice command or a request, comes down after Clear after in Settings → Outputs → Screens: 120 seconds by default, 0 to never clear.',
            'While that verse is up, only another verse, something you choose, or its clear time replaces it. Song slides and AI notes the app would show are not put over it.',
            'With Keep a verse up when asked on, “leave it up” adds one clear time, up to Times one verse may be held (3 by default). Both are in Settings → Transcription → Advanced.'
          ]
        },
        {
          h: 'Clearing the screen',
          list: [
            'Clear, above the Program preview, or Shift+X takes everything down.',
            'The ▾ beside Clear offers Clear slide (Shift+C), Clear media (Shift+M), Clear props (Shift+P) and Clear messages (Shift+E).',
            'Shift+B blacks out every screen; press it again to bring them back.',
            'With Screen commands on, saying “clear screen” clears the slide and the background; props and messages stay.'
          ]
        },
        {
          h: 'A scripture theme for each screen',
          p: 'Each screen can show scripture its own way, such as a lower third on the livestream and full screen on the projector.',
          steps: [
            'Press Scripture theme beside the translation button on the Bible screen, or right-click a screen in Settings → Outputs → Screens and choose to edit its theme.',
            'Choose Scripture at the top of the editor.',
            'Pick a theme on the left, or press + to copy the one shown.',
            'Under Attached to, tick the screens that should use it. A screen with none ticked uses the default scripture theme.',
            'Set the layout preset, text, options and background, then press Save theme.'
          ]
        },
        {
          h: 'What the audience sees',
          list: [
            'The verse text in the Scripture text box and the reference in its own box, placed by the Lower third or Full screen / center preset.',
            'Show translation name adds the translation after the reference. Show verse number adds numbers, superscript or inline. Show on output hides either box.',
            'A background of None lets the media layer show through; Solid, Gradient, Image and Video cover it.',
            'Fade when content changes fades verses in and out on every screen that uses the theme, and on the web display mirroring it. Verses put up by Auto live always cut straight in.',
            'The web display follows the theme of the screen it mirrors, set under Mirrors in Settings → Outputs → Web display (Standard and above).'
          ]
        }
      ]
    }
  ]
}
