import type { DocGroup } from '../content'

export const SERVICE: DocGroup = {
  name: 'Slides and songs',
  items: [
    /* ------------------------------------------------------------ library */
    {
      id: 'library',
      title: 'Library and playlists',
      crumb: 'Slides and songs / Library and playlists',
      lede: "Keep every song and presentation in the library, and build each service's running order as a playlist.",
      sections: [
        {
          h: 'The Presentation screen',
          p: 'Three panes, resized by dragging the edges between them: the Library and AI notes tabs on the left with the live transcript below them, the open item’s slides with the media dock under them in the middle, and the Program preview with the Props, Messages and Stage tabs on the right. The Library tab lists folders and playlists at the top and the items of the one you click below; drag the line between them to resize, and double-click it to reset.'
        },
        {
          h: 'Items and folders',
          p: 'Everything you show is an item: a song, a presentation, scripture or media. Every item lives in a library folder; a new library starts with Songs, Presentations, Scripture and Service assets. To find anything, press Ctrl+K (⌘K on Mac) and search by title, artist or a line of a lyric; Enter opens the result and Shift+Enter sends it live.',
          list: [
            'New folder: on the Library tab, click the + beside Folders.',
            'Click a folder or playlist to list its items below; click it again to close the list.',
            'Right-click a folder to open, rename or delete it, or to make a folder inside it.'
          ],
          note: 'Deleting a folder never deletes its items. Items in a folder inside another move up to that folder; items in a top-level folder go back to the folder for their kind, such as Songs.'
        },
        {
          h: 'Adding content',
          p: 'Use + Add content above the slides, or right-click empty space in the Library tab. Anything new asks which library folder it goes in and, optionally, which playlist.',
          list: [
            'New song: paste the lyrics. Section names such as [Chorus] or Verse 2: on their own line become the slides\' sections.',
            'New presentation: an empty presentation. File → New Item (Ctrl+N, ⌘N on Mac) does the same.',
            'Quick import (Shift+I): turn pasted or dropped text into slides, in the open item or a new presentation or song.',
            'Import a service…: a run sheet and song sheets, read together into playlists and an order of service.',
            'PowerPoint…: a .pptx, .ppsx, .ppt or .pps deck.',
            'Song files…: text, OpenLP, OpenSong and ProPresenter song files.',
            'Media: images and video as slides.',
            'Bible verse: opens the Bible screen.'
          ]
        },
        {
          h: 'Playlists',
          p: 'A playlist is one service\'s running order. It points at library items, so editing a song in a playlist edits it in the library. Headings from the order of service loaded in Timer also show in the list; they cannot be moved or removed here.',
          steps: [
            'On the Library tab, click the + beside Playlists and name it. File → New Playlist (Ctrl+Shift+N, ⇧⌘N on Mac) does the same.',
            'Click a playlist to list its items below, in running order.',
            'Add items with the + beside the item count, by dragging an item from a folder onto a playlist, or with Add to playlist on a library item\'s right-click menu.',
            'Drag rows to reorder them.',
            'To divide the list, choose Section heading… from the + menu and drag the heading into place.'
          ],
          note: 'Right-click a playlist to rename, duplicate, export or delete it, or to load it into a timer schedule. Deleting a playlist leaves its items in the library.'
        },
        {
          h: 'Slides and going live',
          p: 'Click a slide to send it live; the live slide is outlined in red. Each slide also has Go live and Edit buttons, and ▶ Present sends the first slide and turns the output on. If the output is off or blacked out, the slide is marked as held; hover it to see why.',
          list: [
            'Space, → or Page Down: next slide, continuing into the next item at the end.',
            'Backspace (⌫ on Mac), ← or Page Up: previous slide.',
            'Shift+Enter: send the selected slide live.',
            'Enter: quick edit the selected slide\'s text. F2 or E: open it in the slide editor. In a song, E jumps to the Ending instead (see Section hotkeys).',
            'Filter slides narrows the deck by text or section; Grid, List and Size change the view.'
          ]
        },
        {
          h: 'Selecting several slides',
          p: 'Shift-click selects a range and Ctrl-click (⌘-click on Mac) adds or removes one slide; neither sends anything live. Right-click the selection to copy, group, duplicate, split or delete it. Split makes one slide per paragraph, or per line if there are no blank lines.',
          list: [
            'Ctrl+A (⌘A on Mac): select every slide.',
            'Ctrl+C and Ctrl+V (⌘C and ⌘V on Mac): copy and paste slides.',
            'Ctrl+D (⌘D on Mac): duplicate.',
            'Delete (⌘⌫ on Mac): delete, after asking.'
          ]
        },
        {
          h: 'Slide actions',
          p: 'A slide can do more when it goes live, as in ProPresenter. Right-click a slide, or a selection, and choose Add action. Slides with actions show small icons in the corner of the thumbnail; hover them to see what they do.',
          list: [
            'Clear: take down everything, the media, the props or the messages.',
            'Media…, or Media action… on the same menu: put a picture or video from the media library on the media layer.',
            'Props and Message: show or hide one. A message shows with the words last typed into it.',
            'Timer: start, pause or reset the timer, move to the next session, or start a session from the loaded schedule.',
            'Stage, Stage message… and Hide stage message: change what the stage screens show.'
          ],
          note: 'Actions run when the slide is sent live: a click, a hotkey, Next and Previous, the phone remote, the API, the director or a session trigger. Clear all runs before the slide goes up; the rest run after it, in order. To remove one, use Actions on the same menu, or the Slide tab of the slide editor. An action whose prop, message or file has been deleted is skipped.'
        },
        {
          h: 'Removing and restoring',
          list: [
            'Remove from playlist, on the right-click menu of an item under a playlist, takes the item out of this service only.',
            'Delete from library, on the right-click menu of an item under a folder, or under ··· above the slides, deletes the item and takes it out of every playlist.',
            'Deleted items wait in Settings → Recovery for 60 days, or as long as Keep deleted items for says. Restore puts an item back in the library and in its playlists.'
          ],
          note: 'Recovery holds items, playlists and schedules. Deleted slides and folders cannot be restored.'
        }
      ]
    },

    /* ------------------------------------------------------- slide editor */
    {
      id: 'slide-editor',
      title: 'Slide editor',
      crumb: 'Slides and songs / Slide editor',
      lede: 'Design slides with text, media, shapes, icons, timers and HTML, layer by layer.',
      sections: [
        {
          h: 'Opening the editor',
          p: 'The editor works on a copy of the item. Nothing changes in the library, or on the screens, until you save.',
          list: [
            'Click Edit slide above the deck, or Edit on a slide.',
            'Select a slide and press F2 or E.',
            'Choose ··· → Edit service item.',
            'Click Open full editor in Quick edit.'
          ]
        },
        {
          h: 'Finding your way',
          p: 'Slides and their layers are on the left, the canvas and the slide\'s notes in the middle, and the inspector on the right with Text, HTML, Layer, Slide and Canvas tabs. Zoom, Rulers and the Hand tool (H) are under the canvas. With no layer selected, the arrow keys move between slides.'
        },
        {
          h: 'Adding to a slide',
          list: [
            'Text box (T): double-click a text box to type in it, or select it and press Enter.',
            'Timer: the running timer as M:S or H:M:S, with what to do when it ends or overruns.',
            'Image and Video: a picture or video layer, from the media window. Choose media… in the Layer tab replaces the selected picture; in the Slide tab it sets the background.',
            'Insert icon and Insert shape: pick from the built-in sets.',
            'HTML layer: your own HTML and CSS, in the HTML tab.',
            'Right-click the canvas for Add text box, Add timer, Add HTML layer, Paste slide and Slide properties.'
          ]
        },
        {
          h: 'Layers',
          p: 'Every text box, picture and shape is a layer, listed under the slides. Click the eye to hide one; right-click it to rename, duplicate, bring it forward, send it backward or delete it. Linked text, in the Text tab, keeps a text box\'s words and style the same on every slide where it is linked.',
          list: [
            'Arrow keys nudge the selected layers; hold Shift to move ten times as far.',
            'Ctrl+A (⌘A on Mac) selects every layer on the slide.',
            'Ctrl+D (⌘D on Mac) duplicates the selection; Delete or Backspace removes it.'
          ]
        },
        {
          h: 'Slide settings and notes',
          p: "The Slide tab holds the item's title, artist, copyright and CCLI number, and the slide's background: solid, gradient, image or video, with a dim control. Animations sets the slide transition, and layer entrances that preview in the editor only.",
          note: 'To follow a presentation named in the order of service, the app matches what is said against each slide’s notes, under the canvas. Write the point each slide makes, or the verse it leads to.'
        },
        {
          h: 'Quick edit',
          p: 'To change only the words, right-click a slide on the Presentation screen and choose Quick edit, or select it and press Enter. It shows every text box on the slide. Ctrl+Enter (⌘Enter on Mac) saves.'
        },
        {
          h: 'Saving, closing and exporting',
          list: [
            'Save (Ctrl+S, ⌘S on Mac) saves and keeps the editor open.',
            'Save ▾ has Save and close, Save as theme… and Discard changes.',
            '← Back or Esc closes the editor, asking first if there are unsaved changes.',
            'Undo and redo: Ctrl+Z and Ctrl+Shift+Z (⌘Z and ⇧⌘Z on Mac).',
            'The ↓ button above the slide list saves, then exports the slides as PNG images into a folder named after the item, in the folder you choose. Images are 1920×1080, or 3840×2160 on Pro.',
            '··· → Download slide images, on the Presentation screen, exports without opening the editor.'
          ]
        }
      ]
    },

    /* --------------------------------------------------- themes/templates */
    {
      id: 'themes-templates',
      title: 'Themes and templates',
      crumb: 'Slides and songs / Themes and templates',
      lede: 'Give items a consistent look, set how scripture and notes look on each screen, and choose how pasted text becomes slides.',
      sections: [
        {
          h: 'Three different things',
          list: [
            'A theme is a slide look: a background, a text style and any extra layers such as a logo. You apply it to an item.',
            'Scripture and AI notes themes set how verses and notes look on a screen. You attach them to outputs.',
            'A text import template decides how Quick import splits text into slides.'
          ]
        },
        {
          h: 'Applying a theme to an item',
          steps: [
            'Open the item on the Presentation screen.',
            'Click Theme ▾ above the slides, or ··· → Theme. It lists the themes with Show in menus ticked in Settings → Themes; the one new items start with is tagged Default.',
            'Choose a theme. Every slide in the item takes its background, text style, text position and layers, such as a logo.',
            'To restyle only some slides, select them, right-click one and choose Theme.'
          ],
          note: 'A theme changes the slides themselves, so choosing another later replaces it, layers included. A screen given a Slide theme by the live look (Settings → Outputs → Looks) restyles slides on that screen only, with that theme’s layers in place of the item theme’s.'
        },
        {
          h: 'Managing themes',
          p: 'Settings → Themes shows the built-in themes and your own, each with Preview, Edit and Duplicate; right-click one to rename, export or delete it. Built-in themes cannot be renamed or deleted.',
          list: [
            'Built in: Clean, Lower third, Bold, Serif, Boxed and Gradient. Duplicate one to make it your own.',
            '+ New theme opens a new theme in the slide editor.',
            'Save as theme…, in the slide editor\'s Save ▾ menu, makes a theme from the slide you are on.',
            'Import brings in .astheme files; Export writes one.',
            'Show in menus offers a theme in the Theme menus on the Presentation screen.',
            'Default theme for new items, at the top, sets the theme new items start with: items you make, and imported lyrics, song files, text and Import a service songs. PowerPoint and ProPresenter imports keep their own design.',
            'New slides in an item take its theme: New slide, the editor\'s Add slide, text pasted as a slide, Add as slide and Quick import. Duplicated and pasted slides keep their look.'
          ]
        },
        {
          h: 'Editing a theme',
          p: 'A theme opens in the slide editor as one sample slide. Set the background in the Slide tab and the text style in the Text tab, move the sample text to where the words should go, add any layers, and save.'
        },
        {
          h: 'Scripture themes',
          p: 'Scripture and AI notes themes have their own editor: click Scripture theme on the Bible screen, beside the translation button, or right-click a screen in Settings → Outputs. See Scripture themes under Screens and outputs.'
        },
        {
          h: 'Text import templates',
          p: 'Settings → Text import templates holds the templates Quick import offers, starting with Announcement, Sermon Notes, Prayer Points, Reading Slides and Lyrics Import. Edit changes one, + Add template makes your own, and Run preview tries a template on sample text.',
          list: [
            'Simple: split by line break, blank line, sentence, or every N lines.',
            'Regex: start a new slide at each match of a pattern.',
            'JavaScript: a function that takes the text and returns the slides.',
            'AI: a prompt sent to your AI provider, optionally with its own provider and model.',
            'Scripture: Auto-load Bible verses inserts the verse text for references found in the text, in the Default translation you pick.',
            'Templates export and import as .astpl files.'
          ]
        }
      ]
    },

    /* -------------------------------------------------------------- songs */
    {
      id: 'songs',
      title: 'Songs and following',
      crumb: 'Slides and songs / Songs and following',
      lede: 'Keep songs as items with sections, jump between sections with one key, and let the app follow the singing.',
      sections: [
        {
          h: 'Song items',
          p: 'A song is an item whose type is Song. Its slides are usually grouped into sections such as Verse 1, Chorus or Bridge, each with a coloured label; to set one, right-click a slide and choose Group. The title, artist, copyright and CCLI number are in the slide editor\'s Slide tab. To switch an item between song and presentation, choose ··· → Type above the slides, or Type on its right-click menu in the sidebar.'
        },
        {
          h: 'Getting songs in',
          p: 'Only song items are followed. Make one in the app or import it.',
          list: [
            '+ Add content → New song: paste the lyrics, with each section name on its own line as below.',
            'Quick import: choose Song under Type when it makes a new item.',
            'ProPresenter: the Songs library of a workspace, from Settings → Integrations → ProPresenter import.',
            '+ Add content → Song files…: .txt or .md files with labelled sections, OpenLP and OpenSong .xml files, and ProPresenter .pro, .pro6 and .pro5 files.',
            'Song sheets in PDF or Word, alone through Song files… or with a run sheet through Import a service….'
          ],
          code: 'Verse 1:\nAmazing grace, how sweet the sound\nThat saved a wretch like me\n\nChorus:\nMy chains are gone\nI have been set free\n\n[Bridge]\nThe earth shall soon dissolve like snow'
        },
        {
          h: 'Section hotkeys',
          p: 'On the Presentation screen, press a section\'s key to send the first slide of that section in the open item live: V for Verse, 1 to 4 for Verse 1 to 4, C for Chorus, B for Bridge, P for Pre-Chorus, T for Tag, I for Intro, E for Ending and O for Outro. Change them in Settings → Songs & lyrics.',
          list: [
            'Section hotkeys turns them all on or off.',
            'Only when a song is open keeps letter keys free in items that have no sections.',
            'To change a key, click Set beside the section and press the new key; Backspace or Delete sets it to Off.',
            'The checkbox at the end of a row turns that key on or off, and the colour sets the section\'s label colour.',
            'Reset groups restores the default keys and colours.'
          ],
          note: 'Section keys come before the Presentation screen\'s own letter keys, so while E is the Ending key, use F2 to open the slide editor.'
        },
        {
          h: 'Following the singing',
          p: "While Auto in the header runs the service, with an order of service loaded in Timer, the app puts up the slide being sung and keeps its place through verses and repeated choruses. It follows only song items in the service's playlist.",
          list: [
            'It looks for songs during items whose type is Songs or Thanksgiving, and when it hears singing elsewhere.',
            'An item in the order of service can name its own list in its Songs field; only songs in that list are followed there.',
            'With an AI provider set up in Settings → AI providers, it asks the AI when it is unsure which song is being sung.',
            'A song slide comes down about 45 seconds after the singing stops.',
            'While a verse is on the screens, song slides wait.'
          ]
        },
        {
          h: 'Before the service',
          steps: [
            'Put every song for the day in the playlist, or in the list each item names.',
            'Check that each one was imported as a song (see Getting songs in).',
            'Make the lyrics match what your choir sings, including the language and the repeats.',
            'In the order of service, set the Type of each singing item to Songs or Thanksgiving.'
          ]
        },
        {
          h: 'When it follows the wrong song',
          list: [
            'Click the right slide. The app follows on from the song and slide you put up.',
            'Press Shift+C to take the slide down and leave any background up.',
            'Afterwards, check that the right song was in the list and whether the two songs share lines.'
          ]
        }
      ]
    },

    /* -------------------------------------------------------------- media */
    {
      id: 'media',
      title: 'Media',
      crumb: 'Slides and songs / Media',
      lede: 'Keep backgrounds and video in the media dock, put them under your slides, and add free stock images and video.',
      sections: [
        {
          h: 'The media dock',
          p: 'The dock is under the slides on the Presentation screen; drag the divider up for more room. Its shelves run along the top: Stock, All media, then your own.',
          list: [
            'Click Add media, or drag files from your desktop onto the dock. They go onto the open shelf.',
            'The + after the shelves makes a new one. Right-click a shelf to rename or delete it; its files stay in All media.',
            'Drag a box across the empty space to select the tiles it touches. Ctrl-click (⌘-click on Mac) adds or removes a tile, Shift-click selects a range, and Ctrl+A (⌘A) selects the whole shelf. Esc, or a click on empty space, clears the selection.',
            'Drag a tile onto a shelf to move it there, onto the slides to add it, or along a shelf to reorder it. Dragging a selected tile takes the whole selection.',
            'Right-click a selection to add it as slides, move it to a shelf, or delete it.'
          ]
        },
        {
          h: 'The media layer',
          p: 'Click a tile to send it to the media layer, under the slides. A background stays up while slides and verses change on top of it, and its tile is outlined in red while it is on screen. Video on the media layer plays muted and loops.',
          list: [
            'Clear media (Shift+M), beside Clear all above the Program preview, takes the media down and leaves the slide. Clear all (Shift+X) takes everything down.',
            'Or right-click the live tile and choose Clear media layer.'
          ]
        },
        {
          h: 'Media as slides',
          p: 'Drag a tile onto the slides, or right-click it and choose Add as slide, to add it to the open item as a full-screen slide. + Add content → Media, or Insert media on the slide grid\'s right-click menu, opens the media window instead:',
          list: [
            'Upload: files from this computer.',
            'Media library: files already in AutoSermon.',
            'Network: an address to open on another device on the same network, to upload from it.',
            'Web: a YouTube or Vimeo link, or a direct link to a video or image file.'
          ]
        },
        {
          h: 'Stock images and video',
          steps: [
            'Click Stock, the first shelf.',
            'Choose Stills or Motion, then search or click one of the suggested words.',
            'Hover a result to see its author and licence, and click it to download it into All media.'
          ],
          note: 'Stock needs an internet connection. Its video is mostly documentary footage rather than backgrounds.'
        },
        {
          h: 'Supported files',
          p: 'Files are copied into the media library, so the original can be moved or deleted.',
          list: [
            'Images: PNG, JPG, GIF, WebP, AVIF and BMP.',
            'Video: MP4, M4V, MOV and WebM.',
            'Audio files can be kept in the media library but do not show in the dock.',
            'Delete, on a tile\'s right-click menu or the Delete key (⌘⌫ on Mac), asks first. Slides that use the file lose their background.'
          ],
          note: 'AVI, MKV, MPEG, WMV and HEIC files do not play and are not added. Convert them to MP4, WebM, JPG or PNG first.'
        }
      ]
    },

    /* ---------------------------------------------------------- importing */
    {
      id: 'importing',
      title: 'Importing',
      crumb: 'Slides and songs / Importing',
      lede: 'Bring in a ProPresenter library, PowerPoint decks, lyrics and text, and AutoSermon files.',
      sections: [
        {
          h: 'ProPresenter library',
          p: 'Settings → Integrations → ProPresenter import reads a ProPresenter workspace: the folder holding Libraries, Media and Playlists. It opens Documents/ProPresenter when that folder exists; otherwise click Browse. ProPresenter does not need to be installed.',
          steps: [
            'Tick the libraries to import. A library called Songs imports as songs; the others import as presentations.',
            'Tick any media folders to copy into the media dock. They start unticked, and each shows its size.',
            'Leave the playlists ticked (All, under Playlists) to rebuild them in AutoSermon.',
            'Click Import. Stop ends it early, and whatever was already imported stays.'
          ]
        },
        {
          h: 'What the ProPresenter import brings',
          list: [
            'Each library becomes a library folder of the same name.',
            'Songs come in as words, with their ProPresenter sections.',
            'Other presentations keep the pictures and videos their slides show. These belong to the slides, not the media dock. Pictures that cannot be found are counted in the result.',
            'Media folders you tick are copied into the media dock, each on a shelf named after the folder.',
            'Playlists are rebuilt from the imported items, so tick their libraries too.'
          ],
          note: 'Importing again updates only what changed in ProPresenter. A song you edited in AutoSermon is overwritten if its ProPresenter file has changed since.'
        },
        {
          h: 'PowerPoint',
          p: "+ Add content → PowerPoint… imports .pptx, .ppsx, .ppt and .pps files into the folder you choose. Hidden slides are left out. Each slide's words and speaker notes go into its notes, which is how the app follows the deck as it is preached.",
          list: [
            'On Windows with PowerPoint installed, each slide is a picture of the slide exactly as it looks in PowerPoint.',
            'Without PowerPoint, and on Mac and Linux, slides are built with editable text boxes and pictures. Fonts, effects and SmartArt can differ, so check the deck before the service.',
            'Old .ppt and .pps files need PowerPoint on Windows. Anywhere else, save them as .pptx first.'
          ]
        },
        {
          h: 'Text and lyrics',
          p: 'Quick import (Shift+I, or + Add content → Quick import) turns pasted text, or a dropped .txt or .md file, into slides. Choose a template, pick the open item or New service item… under Import into, check the preview, and click Import.',
          list: [
            'With No template, each blank line starts a new slide.',
            'Other templates, set up in Settings → Text import templates, split text other ways. An AI template needs Preview with AI and an AI provider.',
            'Section names such as [Chorus] or Verse 2: on their own line become the slides\' sections.',
            'A new item is a presentation unless you choose Song under Type. + Add content → New song opens Quick import ready for lyrics.',
            'AI slide builder, above the slides, opens Quick import with an AI template chosen.'
          ]
        },
        {
          h: 'A whole service',
          p: "+ Add content → Import a service… reads a Sunday's run sheet and song sheets together, as PDF, Word, text, Markdown or CSV. It makes a playlist for each service with its songs in order, and an order of service that points at them.",
          note: 'A run sheet in a PDF table is read exactly. A Word list, or a PDF whose table did not survive, is read by your AI provider when one is set up.'
        },
        {
          h: 'AutoSermon files',
          p: 'File → Import… (Ctrl+O, ⌘O on Mac) opens any AutoSermon file. Every import is a new copy, so importing the same file twice gives you two.',
          list: [
            '.assvc: a whole service, with its playlist, items, themes, media and order of service. File → Export… (Ctrl+Shift+E, ⇧⌘E on Mac) saves the open playlist as one.',
            '.asitem: one song or presentation, from Export… under ··· above the slides or on the item\'s right-click menu.',
            '.astheme and .astpl: a theme or a text import template, exported from Settings → Themes and Settings → Text import templates.',
            '.assched: an order of service. .aslayout: a scripture or AI notes theme, from Export… on its right-click menu in the theme editor.',
            '.asbak: the whole library, from File → Back Up… (Ctrl+Alt+B, ⌥⌘B on Mac).',
            '.asbible: a Bible translation, installed from the Bible screen rather than here.'
          ],
          note: 'Opening a .asbak with Import adds it alongside your library. To replace the library with it, use File → Restore from Backup….'
        }
      ]
    }
  ]
}
