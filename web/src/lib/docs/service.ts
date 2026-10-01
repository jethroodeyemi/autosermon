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
          p: 'The Presentation screen has three panes; drag the edges between them to resize. On the left are the Library and AI notes tabs. The Library tab lists folders and playlists at the top and, below them, the items of the one you click; drag the line between the two to give either more room, and double-click it to reset. In the middle are the slides of the open item with the media dock under them, and on the right the program preview and the live transcript.',
        },
        {
          h: 'Items and folders',
          p: 'Everything you show is an item: a song, a presentation, scripture or media. Every item lives in a library folder, and a new library starts with Songs, Presentations, Scripture and Service assets. To find anything, press Ctrl+K (⌘K on Mac) and search by title, artist or a line of a lyric; Enter opens the result and Shift+Enter sends it live.',
          list: [
            'New folder: on the Library tab, click the + beside Folders.',
            'Click a folder to list its items below, and click it again to list every item.',
            'Right-click a folder to open, rename or delete it, or to make a folder inside it. A folder inside another is shown indented under it.'
          ],
          note: 'Deleting a folder never deletes its items. Items in a folder inside another move up to that folder; items in a top-level folder go back to the folder for their kind, such as Songs.'
        },
        {
          h: 'Adding content',
          p: 'Use + Add content above the slides, or right-click empty space in the Library tab. Anything new asks which library folder it goes in and, optionally, which playlist.',
          list: [
            'New song: paste the lyrics and make a song. Section names such as [Chorus] or Verse 2: on their own line become the slides\' sections.',
            'New presentation: an empty presentation. File → New Item (Ctrl+N, ⌘N on Mac) does the same.',
            'Quick import (Shift+I): paste or drop text and turn it into slides, added to the open item or as a new presentation or song.',
            'Import a service…: a run sheet and song sheets, read together into playlists and an order of service.',
            'PowerPoint…: a .pptx, .ppsx, .ppt or .pps deck.',
            'Song files…: song files from text, OpenLP, OpenSong and ProPresenter.',
            'Media: images and video as slides.',
            'Bible verse: opens the Bible screen.'
          ]
        },
        {
          h: 'Playlists',
          p: 'A playlist is one service\'s running order. It points at library items, so editing a song in a playlist edits the song in the library. Headings from the order of service loaded in Timer also show in the list; they cannot be moved or removed here.',
          steps: [
            'On the Library tab, click the + beside Playlists and name it. File → New Playlist (Ctrl+Shift+N, ⇧⌘N on Mac) does the same.',
            'Click a playlist to open it and list its items below, in running order.',
            'Add items with the + beside the item count, by dragging an item from a folder onto a playlist, or by right-clicking a library item and choosing Add to playlist.',
            'Drag rows to reorder them.',
            'To divide the list, choose Section heading… from the + menu and drag the heading into place.'
          ],
          note: 'Right-click a playlist to rename, duplicate, export or delete it, or to load it into a timer schedule. Deleting a playlist leaves its items in the library.'
        },
        {
          h: 'Slides and going live',
          p: 'Click a slide to send it live; the live slide is outlined in red. Each slide also has Go live and Edit buttons, and ▶ Present sends the first slide and turns the output on. If the output is off or blacked out, the slide is marked as held instead; hover it to see why.',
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
          p: 'Shift-click selects a range and Ctrl-click (⌘-click on Mac) adds or removes one slide; neither sends anything live. Right-click the selection to copy, group, duplicate, split or delete all of it at once. Split breaks a slide into one slide per paragraph, or per line if it has no blank lines.',
          list: [
            'Ctrl+A (⌘A on Mac): select every slide.',
            'Ctrl+C and Ctrl+V (⌘C and ⌘V on Mac): copy and paste slides.',
            'Ctrl+D (⌘D on Mac): duplicate.',
            'Delete (⌘⌫ on Mac): delete, after asking.'
          ]
        },
        {
          h: 'Removing and restoring',
          list: [
            'Remove from playlist, on the right-click menu of an item listed under a playlist, takes the item out of this service only.',
            'Delete from library, on the right-click menu of an item listed under a folder or All items, or under ··· above the slides, deletes the item and takes it out of every playlist that uses it.',
            'Deleted items wait in Settings → Recovery, for 60 days unless you change Keep deleted items for. Restore puts an item back in the library and in the playlists it was in.'
          ],
          note: 'Recovery holds items only. Deleted slides, playlists and folders cannot be restored there.'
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
            'Text box: double-click a text box to type in it, or select it and press Enter.',
            'Timer: shows the running timer as M:S or H:M:S, with what to do when it ends or overruns.',
            'Image and Video: add a picture or a video to the slide as a layer, from the media window. Choose media… in the Layer tab replaces the selected picture, and in the Slide tab sets the background.',
            'Insert icon and Insert shape: pick from the built-in sets.',
            'HTML layer: write your own HTML and CSS in the HTML tab.'
          ],
          note: 'Press T for a text box. Right-click the canvas for Add text box, Add timer, Add HTML layer, Paste slide and Slide properties.'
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
          note: 'Notes under the canvas are how the app follows a presentation named in the order of service: it moves through the slides by matching what is said against them. Add the point each slide makes, or the verse it leads to.'
        },
        {
          h: 'Quick edit',
          p: 'To change only the words, right-click a slide on the Presentation screen and choose Quick edit, or select it and press Enter. It shows every text box on the slide and leaves everything else alone. Ctrl+Enter (⌘Enter on Mac) saves.'
        },
        {
          h: 'Saving, closing and exporting',
          list: [
            'Save (Ctrl+S, ⌘S on Mac) saves and keeps the editor open.',
            'Save ▾ has Save and close, Save as theme… and Discard changes.',
            'Close, ← Back or Esc closes the editor, asking first if there are unsaved changes.',
            'Undo and redo: Ctrl+Z and Ctrl+Shift+Z (⌘Z and ⇧⌘Z on Mac).',
            'The ↓ button above the slide list exports the slides as PNG images, saving first. You choose a folder, and the images go in a folder named after the item.'
          ],
          note: 'Images are 1920×1080, or 3840×2160 on Pro. ··· → Download slide images on the Presentation screen exports without opening the editor.'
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
            'Click Theme ▾ above the slides, or ··· → Theme. The menus list the themes with Show in menus ticked in Settings → Themes; the one new items start with is tagged Default.',
            'Choose a theme. Every slide in the item takes its background, text style and text position, and the theme\'s own layers, such as a logo.',
            'To restyle only some slides, select them, right-click one and choose Theme. The item keeps its theme.'
          ],
          note: 'Applying a theme changes the slides themselves, so choosing another theme later replaces it, layers included. Screens made with Set up four screens in Settings → Outputs also restyle slides with their own theme, on that screen only; there the screen\'s theme layers take the place of the item theme\'s.'
        },
        {
          h: 'Managing themes',
          p: 'Settings → Themes shows the built-in themes and your own. Each has Preview, Edit and Duplicate buttons; right-click it to rename, export or delete it. Built-in themes can be edited and duplicated, but not renamed or deleted.',
          list: [
            '+ New theme opens a new theme in the slide editor.',
            'Save as theme…, in the slide editor\'s Save ▾ menu, makes a theme from the slide you are on.',
            'Import brings in .astheme files; Export writes one.',
            'Show in menus decides whether a theme is offered in the Theme menus on the Presentation screen.',
            'Default theme for new items, at the top, sets the theme new items start with. Items you make, and lyrics, song files, text and Import a service songs you import, start in it. PowerPoint and ProPresenter imports keep their own design.',
            'Slides made in an item take its theme: New slide, the editor\'s Add slide, text pasted as a slide, Add as slide and Quick import. Duplicated and pasted slides keep their look.'
          ]
        },
        {
          h: 'Editing a theme',
          p: 'A theme opens in the slide editor as one sample slide. Set the background in the Slide tab and the text style in the Text tab, add any layers, and save; the background and text style become the theme\'s defaults.'
        },
        {
          h: 'Scripture themes',
          p: 'Click Scripture theme on the Bible screen, beside the translation button, or right-click a screen in Settings → Outputs. Switch between Scripture and AI notes at the top; the list on the left holds your looks for that kind.',
          steps: [
            'Pick a theme in the list, or right-click one and choose Duplicate to start a new look.',
            'Choose the part to edit (Scripture text, Reference, AI note, Timer or Message), drag it into place on the preview, and set its font, size, colour, outline, shadow and box.',
            'Use Layout preset for Lower third or Full screen / center.',
            'Under Attached to, tick the outputs that should use this theme.',
            'Click Save theme.'
          ],
          note: 'Reset returns the kind you are editing to its default look.'
        },
        {
          h: 'Text import templates',
          p: 'Settings → Text import templates holds the templates Quick import offers, starting with Announcement, Sermon Notes, Prayer Points, Reading Slides and Lyrics Import. Click Edit to change one, or + Add template to make your own. Run preview tries a template on sample text.',
          list: [
            'Simple: split by line break, blank line, sentence, or every N lines.',
            'Regex: start a new slide at each match of a pattern.',
            'JavaScript: a function that takes the text and returns the slides.',
            'AI: a prompt sent to your AI provider, with a provider and model for this template if you want one.',
            'Scripture settings: insert the verse text for references found in the text, in a chosen translation.'
          ],
          note: 'AI templates run on your default AI provider: AutoSermon Cloud when signed in, or your own key from Settings → AI providers. Templates export and import as .astpl files.'
        }
      ]
    },

    /* -------------------------------------------------------------- songs */
    {
      id: 'songs',
      title: 'Songs and following',
      crumb: 'Slides and songs / Songs and following',
      lede: 'Keep songs as items with sections, jump between sections with one key, and let the app follow the room as it sings.',
      sections: [
        {
          h: 'Song items',
          p: 'A song is an item whose type is Song. Its slides are usually marked with sections such as Verse 1, Chorus or Bridge, each shown as a coloured label; to set one, right-click a slide and choose Group. The title, artist, copyright and CCLI number are in the slide editor\'s Slide tab.',
          note: 'To change an item between song and presentation, choose ··· → Type above the slides, or Type on the item\'s right-click menu in the sidebar.'
        },
        {
          h: 'Getting songs in',
          p: 'The app follows song items only. Make one in the app or import it.',
          list: [
            '+ Add content → New song: paste the lyrics, with each section name on its own line as below.',
            'Quick import: choose Song under Type when it makes a new item.',
            'ProPresenter: the Songs library of a workspace, from Settings → Integrations → ProPresenter import.',
            '+ Add content → Song files…: .txt or .md files with their sections labelled, OpenLP and OpenSong .xml files, and ProPresenter .pro, .pro6 and .pro5 files.',
            'Song sheets in PDF or Word, alone through Song files… or with a run sheet through Import a service….'
          ],
          code: 'Verse 1:\nAmazing grace, how sweet the sound\nThat saved a wretch like me\n\nChorus:\nMy chains are gone\nI have been set free\n\n[Bridge]\nThe earth shall soon dissolve like snow'
        },
        {
          h: 'Section hotkeys',
          p: 'On the Presentation screen, press a section\'s key and the first slide of that section in the open item goes live. The keys are V for Verse, 1 to 4 for Verse 1 to 4, C for Chorus, B for Bridge, P for Pre-Chorus, T for Tag, I for Intro, E for Ending and O for Outro. Change them in Settings → Songs & lyrics.',
          list: [
            'Enable song section hotkeys turns them all on or off.',
            'Only when a song is open keeps letter keys free in items that have no sections.',
            'To change a key, click Set beside the section and press the new key; Backspace or Delete sets it to Off.',
            'The checkbox at the end of a row turns that key on or off, and the colour sets the section\'s label colour.',
            'Reset groups restores the default keys and colours.'
          ],
          note: 'Section keys come before the Presentation screen\'s own letter keys, so while E is the Ending key, F2 opens the slide editor.'
        },
        {
          h: 'Following the singing',
          p: "While the service is running (Auto in the header, with an order of service loaded in Timer), the app listens and puts up the slide being sung. It matches how the words sound and the order they come in, so a noisy room and lyrics in any language still work, and it keeps its place through verses and repeated choruses. It only follows song items in the service's playlist.",
          list: [
            'It looks for songs during items whose type is Songs or Thanksgiving, and when it hears singing elsewhere.',
            'An item in the order of service can name its own list in its Songs field; only songs in that list are followed there.',
            'When it is unsure and an AI provider is set up in Settings → AI providers, it asks the AI which song is being sung.',
            'A song slide comes down about 45 seconds after the singing stops.',
            'While a verse is on the screens, song slides wait.'
          ]
        },
        {
          h: 'Before the service',
          steps: [
            'Put every song for the day in the playlist, or in the list each item names.',
            'Check that each one was imported as a song (see Getting songs in above).',
            'Make the lyrics match what your choir sings, including the language and the repeats.',
            'In the order of service, set the Type of each singing item to Songs or Thanksgiving.'
          ]
        },
        {
          h: 'When it follows the wrong song',
          list: [
            'Click the right slide. The app takes the song and slide you put up as its place, and follows the singing on from there.',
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
          p: 'The dock sits under the slides on the Presentation screen; drag the divider up for more room. Its shelves run along the top: Stock, All media, then your own.',
          list: [
            'Click Add media, or drag files from your desktop onto the dock. They go onto the shelf that is open.',
            'The + after the shelves makes a new one. Right-click a shelf to rename or delete it; its files stay in All media.',
            'Drag across the empty space around the tiles to select every tile the box touches. Ctrl-click (⌘-click on Mac) adds or removes a tile, Shift-click selects a range, and Ctrl+A (⌘A) selects the whole shelf. Esc, or a click on the empty space, clears the selection.',
            'Drag a tile onto a shelf to move it there, onto the slides to add it, or along a shelf to reorder it. Dragging a selected tile takes the whole selection with it.',
            'Right-click a selection to add it as slides, move it to a shelf, or delete it.'
          ]
        },
        {
          h: 'The media layer',
          p: 'Click a tile to send it to the media layer, under the slides. A background stays up while slides and verses change on top of it, and its tile is outlined in red while the congregation can see it. Video on the media layer plays muted and loops.',
          list: [
            'Clear ▾ → Clear media (Shift+M), in the Program panel, takes the media down and leaves the slide.',
            'Clear ▾ → Clear slide (Shift+C) takes the slide down and leaves the media.',
            'Clear (Shift+X) takes both down.',
            'Right-click the live tile and choose Take off the media layer.'
          ]
        },
        {
          h: 'Media as slides',
          p: 'Drag a tile onto the slides, or right-click it and choose Add as slide, to add it to the open item as a full-screen slide. + Add content → Media, or Insert media on the slide grid\'s right-click menu, opens the media window instead.',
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
          note: 'Stock comes from Wikimedia Commons and needs an internet connection. Its video is mostly documentary footage rather than backgrounds.'
        },
        {
          h: 'Supported files',
          p: "Files are copied into AutoSermon's media library, so moving or deleting the original does no harm. The same file added twice is stored once.",
          list: [
            'Images: PNG, JPG, GIF, WebP, AVIF and BMP.',
            'Video: MP4, M4V, MOV and WebM.',
            'Audio files can be kept in the media library but do not show in the dock.'
          ],
          note: 'AVI, MKV, MPEG, WMV and HEIC files do not play in AutoSermon and are not added; convert them to MP4, WebM, JPG or PNG first. Delete on a tile\'s right-click menu, or the Delete key (⌘⌫ on Mac), asks first, and slides that use the file lose their background.'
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
          p: 'Settings → Integrations → ProPresenter import reads a ProPresenter workspace: the folder holding Libraries, Media and Playlists. It opens Documents/ProPresenter by itself when that folder exists; for anywhere else, click Browse. ProPresenter itself does not need to be installed.',
          steps: [
            'Tick the libraries to import. A library called Songs imports as songs; every other library imports as presentations.',
            'Tick any media folders to copy into the media dock. They start unticked, and each shows how large it is.',
            'Leave Playlists on to rebuild your ProPresenter playlists in AutoSermon.',
            'Click Import. Stop ends it early, and whatever was already imported stays.'
          ]
        },
        {
          h: 'What the ProPresenter import brings',
          list: [
            'Each library becomes a library folder of the same name.',
            'Songs come in as words, with their ProPresenter sections.',
            'Other presentations keep the pictures and videos their slides show. These belong to the slides and are not in the media dock. They are deleted with the presentation once it is removed from Recovery. Pictures that cannot be found are counted in the result.',
            'Media folders you tick are copied into the media dock, each on a shelf named after the folder.',
            'Playlists are rebuilt from the imported items, so their library has to be ticked too.'
          ],
          note: 'Importing again changes only what changed in ProPresenter and skips the rest. A song you edited in AutoSermon is overwritten if its ProPresenter file has changed since.'
        },
        {
          h: 'PowerPoint',
          p: "+ Add content → PowerPoint… imports .pptx, .ppsx, .ppt and .pps files into the folder you choose. Hidden slides are left out. Each slide's words and speaker notes go into its notes, which is how the app follows the deck as it is preached.",
          list: [
            'With PowerPoint installed on Windows, PowerPoint draws each slide and the slide is that picture, exactly as it looks in PowerPoint.',
            'A deck\'s slide pictures belong to its slides and are not in the media dock. They are deleted with the presentation once it is removed from Recovery.',
            'Without PowerPoint, and on Mac and Linux, the slides are built from the file with editable text boxes and pictures. Fonts, effects and SmartArt can differ, so check the deck before the service.',
            'Old .ppt and .pps files need PowerPoint on Windows. Anywhere else, save them as .pptx first.'
          ]
        },
        {
          h: 'Text and lyrics',
          p: 'Quick import (Shift+I, or + Add content → Quick import) turns pasted text, or a dropped .txt or .md file, into slides. Choose a template, choose whether to append to the open item or make a new one, check the preview, and click Import.',
          list: [
            'With No template, each blank line starts a new slide.',
            'Other templates, set up in Settings → Text import templates, split text other ways. An AI template needs Preview with AI and an AI provider: sign in for AutoSermon Cloud, or add your own key in Settings → AI providers.',
            'Section names such as [Chorus] or Verse 2: on their own line become the slides\' sections.',
            'AI slide builder, above the slides, opens Quick import with an AI template chosen.',
            '+ Add content → Song files… imports song files instead: text with labelled sections, OpenLP and OpenSong .xml, and ProPresenter .pro, .pro6 and .pro5 files.'
          ],
          note: 'A new item is a presentation unless you choose Song under Type. + Add content → New song opens Quick import ready for lyrics.'
        },
        {
          h: 'A whole service',
          p: "+ Add content → Import a service… reads a Sunday's documents together: the run sheet and the song sheets, as PDF, Word, text, Markdown or CSV. It makes a playlist for each service with its songs in order, and an order of service that points at them.",
          note: 'A run sheet in a PDF table is read exactly. A Word list, or a PDF whose table did not survive, is read by your AI provider when one is set up in Settings → AI providers.'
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
          note: 'File → Restore from Backup… replaces the whole library with the backup and empties Recovery; AutoSermon saves a copy of the current library first. Opening a .asbak with Import adds it alongside your library instead.'
        },
        {
          h: 'Plans',
          p: 'Every import on this page works on every plan, Free included. AI templates, AI reading of run sheets and Load schedule → From image (AI) on the Timer screen work on every plan, on AutoSermon Cloud’s AI credits or with your own AI key. ProPresenter output, in Settings → Integrations → Services, needs Standard and above.'
        }
      ]
    }
  ]
}
