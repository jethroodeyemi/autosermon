import type { DocGroup } from '../content'

export const SERVICE: DocGroup = {
  name: 'Slides and songs',
  items: [
    /* ------------------------------------------------------------ library */
    {
      id: 'library',
      title: 'Library and playlists',
      crumb: 'Slides and songs / Library and playlists',
      lede: "Keep every song and presentation in the library, build each service's running order as a playlist, and send slides live.",
      sections: [
        {
          h: 'The Presentation screen',
          p: 'Three panes, resized by dragging the edges between them (the Bible screen has the same sizes): the Library and AI notes tabs on the left, the open presentation’s slides (or, with a playlist open, all its presentations one after another) with the media dock under them in the middle, and the Program preview with the Audio, Messages, Props, Stage, Timer and Macros tabs on the right. The Library tab lists folders and playlists at the top and what is in the one you click below; drag the line between them to resize, and double-click it to reset.'
        },
        {
          h: 'Presentations and folders',
          p: 'Everything you show is a presentation: a song’s words, sermon slides, announcements, readings or pictures. Each one lives in a library folder; a new library starts with Songs, Presentations, Scripture and Service assets. To find anything, press Ctrl+K (⌘K on Mac) and search by title, artist or a line of a lyric. Each presentation is listed once; one found by its words shows the line and opens on that slide. The highlighted result shows beside the list, as Words or Slides; click a slide there to open the presentation at it. Enter opens the result in the Library tab, scrolled into view, and Shift+Enter sends it live. Ctrl+Enter (⌘Enter on Mac), or Add to playlist beside the list, adds it to the open playlist.',
          list: [
            'New folder: on the Library tab, click the + beside Folders.',
            'Folders are listed A–Z, and so are the folders inside each one.',
            'Click a folder or playlist to list what is in it below; click it again to close the list.',
            'Right-click a folder to Open, Rename, Duplicate or Delete it, or choose New folder inside. Duplicate copies the folders and presentations in it too.'
          ],
          note: 'Deleting a folder deletes the folders and presentations in it too, after asking. They wait in Settings → Recovery, where Restore puts the folder back with everything that was in it, in the playlists it was in.'
        },
        {
          h: 'Adding content',
          p: 'Use + Add content above the slides, the + beside the list on the Library tab, or right-click empty space there. New presentations and imports ask which library folder they go in and, optionally, which playlist. The folder and playlist you chose last are chosen for you next time, with songs’ folder kept apart; opening another playlist offers that one instead.',
          list: [
            'New presentation: an empty presentation. File → New Presentation (Ctrl+N, ⌘N on Mac) does the same.',
            'Import text… (Shift+I): paste or drop lyrics, readings or notes, as a new presentation or as slides in the open one.',
            'Import files…: PowerPoint, text, OpenLP, OpenSong and ProPresenter files, and song sheets in PDF or Word.',
            'Import PowerPoint…: a .pptx, .ppsx, .ppt or .pps deck, as pictures, as slides you can edit, or as its text alone.',
            'Import a service…: a run sheet and song sheets, read together into playlists and an order of service.',
            'Media…: pictures and video as slides, from the media window.'
          ],
          note: 'The web display is switched on in the menu under the Program preview, or in Settings → Outputs → Web display. Other computers running AutoSermon are listed under Settings → Network → Available computers.'
        },
        {
          h: 'Presentation options',
          p: 'The ··· button above the slides, and the right-click menu of a presentation on the Library tab:',
          list: [
            'Copy slides, to paste into another presentation.',
            'Download slide images: saves every slide as a PNG.',
            'Export…: saves the presentation as a .asitem file.',
            'Edit name: renames the presentation.',
            'Duplicate: puts a copy right after it. In a playlist, the copy goes into the playlist too.',
            'Size: the width and height of its slides (see Slide size).',
            'Edit slide, Reflow and Theme: the slide editor, the reflow editor, and a theme for every slide (see Themes and templates). Above the slides these are buttons of their own.',
            'Delete from library.'
          ]
        },
        {
          h: 'Playlists',
          p: 'A playlist is one service’s running order. It points at presentations in the library, so editing a song in a playlist edits it in the library. Headings from the schedule that is loaded also show in the list; they cannot be moved or removed here.',
          steps: [
            'On the Library tab, click the + beside Playlists, choose New playlist and name it. File → New Playlist (Ctrl+Shift+N, ⇧⌘N on Mac) does the same.',
            'Click a playlist to list what is in it below, in running order.',
            'Add presentations with the + beside the count, by dragging one from a folder onto a playlist, or with Add to playlist on its right-click menu.',
            'Drag rows to reorder them.',
            'Shift-click a row to pick a range and Ctrl-click (⌘-click on Mac) to add or take out one; Ctrl+A (⌘A) picks every row. Right-click or drag the picked rows to add them to a playlist, move them to a folder, take them out of the playlist, reorder, theme, duplicate, export or delete them together. Delete (⌫ on Mac) takes them out of a playlist, or deletes them from a folder after asking; with no rows picked, Delete (⌘⌫ on Mac) does it to the selected row. The same works in a library folder’s list.',
            'To divide the list, choose Section heading… from the + menu and drag the heading into place. Right-click a heading to rename or remove it.'
          ],
          note: 'Right-click a playlist to Rename, Duplicate, Export playlist, Move to a playlist folder or Delete it. Deleting a playlist leaves its presentations in the library.'
        },
        {
          h: 'Scrolling through a playlist',
          p: 'With a playlist open, the slides show every presentation of it one after another, as in ProPresenter: each under its own bar, with its name, + for a new slide and the presentation’s menu (also on right-click), and headings as dividers. Scroll to read ahead; the playlist highlights the presentation you are in. Click a row to jump to its presentation, and click a slide in any presentation to send it live. Next and Previous carry on from the slide on the screens, into the next presentation. A presentation opened from a library folder shows on its own.',
          note: 'Scrolling only moves the highlight in the playlist: the toolbar, Next with nothing up and the section keys stay with the presentation you last clicked or sent live.'
        },
        {
          h: 'Playlist folders',
          p: 'Keep playlists in folders, such as one per month or one per ministry. Playlists and their folders stay in the order you put them in.',
          list: [
            'New playlist folder: click the + beside Playlists and choose New playlist folder, or right-click empty space on the Library tab.',
            'Click a folder to open or close it.',
            'Drag a playlist or a folder onto a folder to put it inside, or between two rows to move it there. Move to, on the right-click menu, does the same.',
            'Right-click a folder for New playlist and New playlist folder inside it, Rename, Duplicate, Move to and Delete. A duplicate has copies of the playlists, which hold the same presentations.',
            'Deleting a folder deletes the playlists in it, after asking. They wait in Settings → Recovery; the presentations in them stay in the library.'
          ]
        },
        {
          h: 'Slides and going live',
          p: 'Click a slide to send it live; the live slide is outlined in red. Each slide’s name, or its group, is under its thumbnail. Right-click a slide for Edit slide, or press E. If the audience screens are off, the slide is marked as held; hover it to see why.',
          list: [
            'Space, → or Page Down: next slide, continuing into the next presentation in the playlist at the end.',
            'Backspace (⌫ on Mac), ← or Page Up: previous slide.',
            'Shift+Enter: send the selected slide live.',
            'Enter: Quick edit the selected slide’s text. E or Ctrl+E (⌘E on Mac): open it in the slide editor. In a presentation with an Ending, E jumps to it instead (see Section hotkeys).',
            'Ctrl+R (⌘R on Mac): open the presentation in the reflow editor at the selected slide.',
            'Filter slides narrows the deck by text or section; Grid, List and Size change the view. In Grid, the slides are drawn at the size chosen, from the left of each row; at the slider’s right end one slide fills the width.',
            'Disable, on a slide’s right-click menu, takes the slide out of the running order without deleting it. Next, Previous and Auto pass over it, and the stage screens do not show it as the next slide. A click still sends it live. Enable, on the same menu, puts it back.'
          ]
        },
        {
          h: 'Slides that move on by themselves',
          p: 'Go to next makes a presentation move on by itself, such as announcements before the service. Click its first slide and the rest follow.',
          steps: [
            'Open the presentation on the Presentation screen.',
            'Click Go to next ▾ above the slides and choose how many seconds each slide stays up, or Custom… to type them.',
            'Click the slide to start from.'
          ],
          list: [
            'Loop to first slide, on the same menu, starts again after the last slide. It is on when you choose a time; turn it off to stop on the last slide.',
            'To give one slide a time of its own, or None so that it waits for a click, right-click it and choose Go to next timer. Several slides can be selected first. The time shows under each slide.',
            'While it runs, the live slide counts down to the next. Click another slide, or use Next or Previous, and it goes on from there. Clear stops it.',
            'A slide with a video that plays once moves on after the video ends.',
            'Disabled slides are passed over.',
            'To turn it off, choose None on the Go to next menu.'
          ]
        },
        {
          h: 'Selecting several slides',
          p: 'Shift-click selects a range and Ctrl-click (⌘-click on Mac) adds or removes one slide; neither sends anything live. Right-click the selection to copy, disable, group, theme, duplicate, split or delete it, or to add an action. Split makes one slide per paragraph, or per line if there are no blank lines.',
          list: [
            'Ctrl+A (⌘A on Mac): select every slide.',
            'Ctrl+C and Ctrl+V (⌘C and ⌘V on Mac): copy and paste slides.',
            'Ctrl+D (⌘D on Mac): duplicate.',
            'Delete (⌘⌫ on Mac, where ⌫ alone is the previous slide): delete. Several slides ask first.'
          ]
        },
        {
          h: 'Slide actions',
          p: 'An action does something else as its slide goes live. Right-click a slide, or a selection, and choose Add action. Slides with actions show small icons in the corner of the thumbnail; hover them to see what they do.',
          list: [
            'Clear: All, Media, Props, Messages, Video input or Audio.',
            'Media…: put a picture or video from the media library on the media layer.',
            'Props and Message: show or hide one. A message shows with the words last typed into it.',
            'Timer: Start, Pause or Reset a timer.',
            'Schedule: Next session, or start a session of the loaded schedule.',
            'Look: switch every audience screen to a saved look (see Looks).',
            'Stage, Stage message… and Hide stage message: change what the stage screens show.',
            'Audio: play a track from the Audio tab.',
            'Switcher: work the Live page’s switcher. Cut to a source or put it on Preview, run Auto, choose the transition, turn a key or picture in picture on or off, lay out the super source, play a media player, set a sound On, AFV or Off, or fade to black. With an ATEM, run one of its macros too.',
            'Video input: put a camera or capture card up (see Video inputs).',
            'Macro: run a macro (see Macros).',
            'Capture: start or end the stream, or start or stop recording.'
          ],
          note: 'Actions run however the slide is sent live: a click, a key, the phone remote or Auto. Clear All runs before the slide goes up; the rest run after it, in order. To remove one, use Actions on the same menu, or the Slide tab of the slide editor. An action whose prop, message, look, macro or file has been deleted is skipped.'
        },
        {
          h: 'Macros',
          p: 'A macro is a set of actions run together with one click, such as Clear all, a look and a walk-in track. Macros are in the Macros tab, on the right of the Presentation and Bible screens.',
          list: [
            'Click a macro to run it. + makes a new one and opens it.',
            'Edit… opens the macro: its name, color, icon, Trigger on startup, and its actions. Add action offers the same actions as a slide; the arrows change their order.',
            'Right-click a macro to add an action, change its color or icon, rename, duplicate, cut, copy, paste or delete it.',
            'Trigger on startup runs the macro each time AutoSermon opens.',
            'Collections sort macros, as playlists sort presentations. Add to puts a macro in another collection too; Move to moves it. The ··· beside the collection makes, renames or deletes one.',
            'Drag a macro to change its place. Grid and List switch the view, and Tile size sets how big the tiles are.',
            'A slide can run a macro as it goes live: Add action → Macro (see Slide actions).'
          ],
          note: 'A macro that runs another macro runs its actions in place. One that would run itself is skipped.'
        },
        {
          h: 'Removing and restoring',
          list: [
            'Remove from playlist, on the right-click menu of a presentation under a playlist, takes the presentation out of this service only.',
            'Delete from library, on the right-click menu of a presentation under a folder, or under ··· above the slides, deletes the presentation and takes it out of every playlist.',
            'Deleted items, folders, playlists and schedules wait in Settings → Recovery for 60 days, or as long as Keep deleted items for says. Restore puts one back; a restored presentation returns to its playlists, and a restored folder brings back the folders and presentations it held. Delete permanently removes one for good, and Empty recovery removes them all.'
          ],
          note: 'Deleted slides cannot be restored.'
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
          p: 'Changes to a presentation are saved as you make them. A slide that is up stays as it is on the screens until you send it live again.',
          list: [
            'Click Edit slide above the deck, or Edit on a slide.',
            'Select a slide and press E or Ctrl+E (⌘E on Mac).',
            'Right-click the presentation on the Library tab and choose Edit slide.',
            'Click Open full editor in Quick edit.'
          ]
        },
        {
          h: 'Finding your way',
          p: 'Slides and their layers are on the left, the canvas and the slide’s notes in the middle, and the inspector on the right with Text, HTML, Layer, Slide and Canvas tabs. The tools for adding layers are at the top. Zoom, Rulers and the Hand tool (H) are under the canvas. With no layer selected, the arrow keys move between slides.'
        },
        {
          h: 'Adding to a slide',
          list: [
            'Text box (T): double-click a text box to type in it, or select it and press Enter.',
            'Fonts: the font list, at the top of the Text tab, has the fonts that come with AutoSermon and every font installed on this computer, with a search box. A computer without the font shows the words in Geist.',
            'Timer: any of your timers (see Schedule and timers), as 0:00 (M:S), 00:00:00 (H:M:S) or the seconds alone, with what to do when it ends.',
            'Media: a picture or video layer, from the media window. Choose media… in the Layer tab replaces the selected layer’s picture or video; in the Slide tab it sets the background.',
            'Insert icon and Insert shape: pick from the built-in sets, a Parallelogram among the shapes. Shapes have Fill & stroke, a Color or a Gradient fill, and Corner radius in the Layer tab.',
            'HTML layer: your own HTML and CSS, in the HTML tab.',
            'Video input: a camera or capture card, live in a box (see Video inputs).',
            'QR code: a link a phone can open from the screen or the stream. Set the link, its colors and its margin in the Layer tab.',
            'Shadow, in the Layer tab, puts a drop shadow under any layer, following its outline.',
            'Right-click the canvas for Add text box, Add timer, Add HTML layer, Paste slide, Select all layers and Slide properties.'
          ]
        },
        {
          h: 'Layers',
          p: 'Every text box, picture and shape is a layer, listed under the slides from back to front. Click the eye to hide one, or the padlock to lock it in place: a locked layer cannot be moved, resized, turned or deleted until you unlock it. Right-click a layer to Rename, Duplicate, Bring forward, Bring to front, Send backward, Send to back, Hide, Lock or Delete it. Linked text (shared across slides), in the Text tab, keeps a text box’s words and style the same on every slide where it is linked. Text box background, also in the Text tab, puts a fill behind the words, with its Box color, Box opacity and Corner radius.',
          list: [
            'Arrow keys nudge the selected layers; hold Shift to move ten times as far.',
            'A layer being moved or resized snaps to the slide’s edges and center, and to the edges and centers of other layers, with a guide line where they meet. Hold Alt (⌥ on Mac) while dragging to move freely, or turn off Snap to slide and objects in the Canvas tab. A layer cannot be dragged completely off the slide.',
            'Drag a box from beside the slide, or from a part of it with no layer, to select every layer it touches; hold Shift or Ctrl (⌘) to add them to the selection.',
            'Ctrl+A (⌘A on Mac) selects every layer on the slide.',
            'Ctrl+D (⌘D on Mac) duplicates the selection; Delete or Backspace removes it.',
            'Ctrl+C and Ctrl+V (⌘C and ⌘V on Mac), or Copy and Paste on a layer’s right-click menu, copy layers into any other editor: another theme, a prop, a message theme or a slide. Text boxes also go between stage layouts and themes.',
            'In the theme, props and message theme editors, drag a layer from the layer list onto another one in the list on the left to copy it there.',
            'Ctrl+] and Ctrl+[ (⌘] and ⌘[ on Mac) move a layer forward and backward; add Shift for front and back.',
            'Rotation, in the Layer tab, turns a layer clockwise by the degrees you type. Or drag the round handle above a selected layer; hold Shift for 15° steps.',
            'Pictures and videos have Fit in the Layer tab: Scale to Fit, Scale to Fill, Stretch to Fill, Scale + Blur or Custom Fit. Videos also have Autoplay video, Loop and Play sound. Sound plays from the audience screens only; the editor, previews and stage screens stay silent.',
            'Visibility, in the Layer tab, shows a layer on the screens only while a text box has text, or has none: choose When all of these are met or When any of these is met, then a text box and Has text or Has no text for each condition. An accent bar set to Text has text goes with the words and is gone on a blank slide. The editor always shows the layer, so you can still edit it.'
          ]
        },
        {
          h: 'The slide list',
          p: 'Right-click a slide in the list for Go live, Copy slide, Duplicate, Rename…, Disable, Group, Transition, Move up, Move down, Split on blank lines and Delete slide. Double-click a slide’s name to rename it; a slide with no name of its own is called by its group, or its number. The + above the list adds a slide.'
        },
        {
          h: 'Slide settings and notes',
          p: 'The Slide tab holds the presentation’s Title, Artist, Copyright and CCLI #, and the slide’s background: Solid, Gradient or Media, with Dim. Media is a picture or a video. A video background has Autoplay video, Loop and Play sound. With Fill off, the slide is transparent and the media layer shows through. It also sets the Highlight color and lists the slide’s Actions. Animations, at the top of the editor, sets the slide transition and its duration, and how each layer comes and goes (see Animations).',
          note: 'To follow a presentation named in the order of service, Auto matches what is said against each slide’s notes, under the canvas. Write the point each slide makes, or the verse it leads to.'
        },
        {
          h: 'Slide size',
          p: 'Slides are 1920 × 1080. For an LED wall, an upright screen or a banner, give the presentation the size of that screen: right-click it and choose Size, or use Size in the editor’s Canvas tab.',
          list: [
            'Screens lists the size of each of your outputs. Common sizes follow, and Custom… takes any width and height.',
            'What is on the slides is resized to fit. Changing back puts everything where it was.',
            'Themes, props, message themes and stage layouts have a Size too, in their editors.',
            'A theme draws slides at its own size. To fill a wide screen with any presentation, make a theme in the screen’s size and choose it in that screen’s look.',
            'On a screen of another shape, a slide shows whole and centered.'
          ]
        },
        {
          h: 'Animations',
          p: 'Animations, at the top of the slide, theme, prop and message theme editors, sets how each layer moves on the screens. The preview at the top of it plays each change as you make it; Play entrance and Play exit play it again there and on the canvas. Choose a layer in its list, then set:',
          list: [
            'Entrance and Exit: the effects played as the slide comes up and as it goes, together, each on its own clock. + Add entrance effect or + Add exit effect adds another, such as a Wipe with a Scale; Remove takes one off. An exit plays its effects backwards.',
            'Each effect: Fade, Rise, Drop, Slide, Wipe, Grow, Zoom, Scale, Pop, Turn, Blur or Flicker, with its Delay (ms), Duration (ms) and Ease: Smooth, Snappy, Gentle, Swift, Bounce, Linear, or Custom for a cubic-bezier curve of your own.',
            'From sets where a Slide, Wipe or Grow comes from: an edge, a corner or the center. For Zoom, Scale, Pop and Turn it is the point it grows or turns about. Distance, From size (%) and From angle (°) set how far it travels, how small it starts and how far it turns.',
            'A Wipe can have a Soft edge, and a Tail (ms): the tail follows the edge, so a line runs across and is gone. Inside its box keeps a layer within its own box, so a tag rises from behind a panel’s edge rather than across it.',
            'A text box can come in All at once, By line, By word or By letter: In order, From the end, From the middle or Random, with Between pieces (ms).',
            'While up keeps a layer moving once its entrance is over: Pulse, Float, Spin, Breathe or Shine, Every so many seconds.',
            'New words, for a text box that stays up from slide to slide: Cut, Cross-fade, or Exit, then entrance.',
            'Build again on each slide plays the layer’s entrance with every slide, rather than leaving it up from one slide to the next.'
          ],
          note: 'The screens play entrances and exits as slides, props and messages come and go. The web display plays the entrances and loops, with each text box’s words coming in whole.'
        },
        {
          h: 'Quick edit',
          p: 'To change only the words, right-click a slide on the Presentation screen and choose Quick edit, or select it and press Enter. It shows every text box on the slide. Ctrl+Enter (⌘Enter on Mac) saves.'
        },
        {
          h: 'Reflow editor',
          p: 'To rework a presentation’s words across its slides, as in ProPresenter’s Reflow, click Reflow above the deck, choose Reflow on its right-click menu, or press Ctrl+R (⌘R on Mac). Every slide’s words are listed on the left, each under its number and group, and the slides they make are on the right. Changes are saved as you make them.',
          list: [
            'Type in a slide’s words to change them; Enter adds a line. A slide with no text box takes one styled like the other slides.',
            'Insert slide break, or Alt+Enter (⌥↵ on Mac), splits the slide at the cursor. The new slide has the same background, layers and style, and plays right after the first in a song’s arrangement.',
            'Backspace at the very start of a slide’s words joins it to the slide before. A slide a song’s arrangement also plays somewhere else stays a slide of its own.',
            '↑ on a slide’s first line and ↓ on its last move to the slide before and after.',
            'Click a slide’s bar to set its group: the ones the presentation has, those in Settings → Songs, or New group….',
            'Click a thumbnail to go to its words. Text size and Size, at the bottom, set how big the words and thumbnails are.',
            'Undo and redo: Ctrl+Z and Ctrl+Shift+Z (⌘Z and ⇧⌘Z on Mac). Done or Esc closes the editor.'
          ]
        },
        {
          h: 'Saving, closing and exporting',
          list: [
            'A presentation is saved as you work. Ctrl+S (⌘S on Mac) saves it at once.',
            'Done, or Esc, saves and closes the editor. Closing AutoSermon saves too.',
            'A theme, prop or message theme is saved when you press Done, or Save on the ⋯ menu (Ctrl+S, ⌘S on Mac), so the screens do not change while you work on it.',
            'The ⋯ menu also has Save as theme… and Discard changes, which puts back what was there when you opened the editor.',
            'If the changes could not be saved, the editor stays open and asks before it closes.',
            'If AutoSermon closes in a crash or a power cut before the last changes were saved, the next start lists them in Recovered changes: Open restores them in the editor, Discard drops them, and Later keeps them for the editor to offer when you open it again.',
            'Undo and redo: Ctrl+Z and Ctrl+Shift+Z (⌘Z and ⇧⌘Z on Mac).',
            'The ↓ button above the slide list saves, then exports the slides as PNG images into a folder named after the presentation, in the folder you choose. Images are 1920×1080, or 3840×2160 on Pro.',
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
      lede: 'Give presentations a consistent look, and choose how pasted text becomes slides.',
      sections: [
        {
          h: 'Two different things',
          list: [
            'A theme is a slide look: a background, a text style and any extra layers such as a logo. You apply it to a presentation.',
            'A theme’s extra layers lie under the slide’s own words and pictures, so a banner sits behind the Title and a slide’s full-screen picture covers an accent bar. To keep one on top, such as a logo, select it in the theme editor and choose Bring to front.',
            'To show each slide small inside a box, such as beside a camera, select the box layer in the theme editor and tick Slides fit inside in the Layer tab. A slide’s own pictures and videos, its background picture or video, and text boxes the theme does not place are drawn scaled to fit in it. A theme has one such box.',
            'Verses and AI notes are set in themes too. Each screen’s look chooses the theme and the text boxes they go in (see Scripture and AI notes).',
            'A text import template decides how Import text splits text into slides.'
          ]
        },
        {
          h: 'Applying a theme to a presentation',
          steps: [
            'Open the presentation on the Presentation screen.',
            'Click Theme ▾ above the slides. It lists your categories, then the themes in each with Show in menus ticked in Settings → Themes; the one new presentations start with is tagged Default. Manage themes… opens Settings → Themes.',
            'Choose a theme. Every slide in the presentation takes its background and layers, such as a logo, and each text box takes the theme’s text box of the same name (see Text boxes by name).',
            'To restyle only some slides, select them, right-click one and choose Theme.'
          ],
          note: 'A theme changes the slides themselves, so choosing another later replaces it, layers included. A screen whose look sets a Theme (Settings → Outputs → Screens → Looks) shows slides in that theme instead, on that screen only.'
        },
        {
          h: 'Managing themes',
          p: 'The Slides tab of Settings → Themes shows the built-in themes and your own, filed in categories. Each has Preview, Edit and Duplicate; right-click one for Rename, Move to, Export and Delete too. Built-in themes can be renamed and deleted like your own, and a deleted one stays deleted.',
          list: [
            'Built in: Clean, Lower third, Bold, Serif, Boxed and Gradient, in System. The scripture and AI notes themes are in Scripture and AI notes. Duplicate one to make it your own.',
            'Above the themes, All and each category, with how many themes it holds: System, My themes, Scripture, AI notes and your own. Click one to show its themes.',
            'New category adds one. Right-click a category to Rename… or Delete it. System and My themes can be renamed but not deleted.',
            'Deleting a category never deletes its themes: built-in ones go back to System, your own to My themes.',
            'Move to, on a theme’s right-click menu, files it in another category.',
            'Every theme menu lists your categories first, then the themes in each.',
            '+ New theme opens a new theme in the slide editor, filed in the category shown, or in My themes when All is shown.',
            'Save as theme…, on the slide editor’s ⋯ menu, makes a theme from the slide you are on.',
            'Import brings in .astheme files; Export writes one.',
            'Show in menus offers a theme in the Theme menus on the Presentation screen.',
            'Default theme for new presentations, at the top, sets the theme they start with: those you make, and imported lyrics, song files, text, a PowerPoint’s text and Import a service songs. Other PowerPoint imports, and ProPresenter’s, keep their own design.',
            'New slides in a presentation take its theme: New slide, the editor’s Add slide, text pasted as a slide, Add as slide and Import text. Duplicated and pasted slides keep their look.'
          ]
        },
        {
          h: 'Editing a theme',
          p: 'A theme opens in the slide editor as one sample slide, marked Editing theme. Set the background in the Slide tab and the text style in the Text tab, move the Text box to where the words should go, add any layers, and save. Each text box’s opacity, rotation and animations are kept too, and every slide that takes the theme gets them.',
          list: [
            'Then move to, in the Slide tab, moves a reading set in this theme to another theme after a number of seconds, such as from full screen to beside the camera (see Scripture and AI notes).',
            'Look change, in Animations, sets how fast the layers this theme shares by name with a screen’s last theme move to their places here as the screen changes to it.'
          ]
        },
        {
          h: 'Text boxes by name',
          p: 'A theme styles a slide’s text boxes by their names, as ProPresenter does. Its main box is called Text; add more with the Text box tool (T), named Title, Subtitle, Reference or your own name, such as points-title. Right-click one to rename, hide, lock or delete it; slides’ text that uses a hidden box is not shown.',
          list: [
            'A slide’s text box takes the theme’s box with the same name. Case, spaces and dashes do not matter.',
            'Otherwise it takes the box its name says it is: points-title or Title 1 is a title, points-text or Lyrics is the words.',
            'Anything else takes the main Text box, so slides with one text box need no renaming.',
            'The built-in themes have a Title box. AutoSermon names its own text boxes Text, and ProPresenter presentations keep the names they had.',
            'Save as theme…, on a slide whose title and words you designed, makes a theme with a box for each of them.',
            'In the Layer tab, untick Styles slides’ “…” text to make a theme’s text box words shown on every slide, or tick it to make it a named box again.'
          ]
        },
        {
          h: 'Text import templates',
          p: 'Settings → Text import templates holds the templates Import text offers, starting with Announcement, Sermon Notes (AI), Prayer Points, Reading Slides and Lyrics Import. Edit changes one, saved as you make the changes; + Add template makes your own, and right-click a template to Duplicate, Export or Delete it.',
          list: [
            'Processing type Simple: split By line break, By blank line (paragraph), By sentence, or Every N lines.',
            'Regex: a new slide starts at each match of a pattern.',
            'JavaScript: a function that takes the text and returns the slides.',
            'AI: a prompt sent to your AI provider. AI provider and AI model can pick a different one for this template.',
            'Available layouts: the slide layouts the template may use.',
            'Scripture: Auto-load Bible verses inserts the verse text for references found in the text, in the Default translation, with Verse numbers Superscript, Inline or Hidden.',
            'Run preview tries the template on the Sample text.',
            'Import, Export all and Export selected use .astpl files.'
          ]
        }
      ]
    },

    /* -------------------------------------------------------------- songs */
    {
      id: 'songs',
      title: 'Songs and following',
      crumb: 'Slides and songs / Songs and following',
      lede: 'Keep songs with their sections, jump between sections with one key, and let the app follow the singing.',
      sections: [
        {
          h: 'Songs in the library',
          p: 'A song is a presentation like any other. Its slides are usually grouped into sections such as Verse 1, Chorus or Bridge, each with a colored label; to set one, right-click a slide and choose Group. The title, artist, copyright and CCLI number are in the slide editor’s Slide tab. There is no type to choose: AutoSermon tells lyrics from their words. If a short song is not followed line by line, keep it in the Songs folder, name its sections or give it its CCLI number.'
        },
        {
          h: 'Getting songs in',
          p: 'Make one in the app or import it.',
          list: [
            '+ Add content → Import text… (Shift+I): paste the lyrics, with each section name on its own line as below.',
            'ProPresenter: the Songs library of a workspace, from Settings → Integrations → ProPresenter import.',
            '+ Add content → Import files…: .txt or .md files with labeled sections, OpenLP and OpenSong .xml files, and ProPresenter .pro, .pro6 and .pro5 files.',
            'Song sheets in PDF or Word, alone through Import files… or with a run sheet through Import a service….'
          ],
          code: 'Verse 1:\nAmazing grace, how sweet the sound\nThat saved a wretch like me\n\nChorus:\nMy chains are gone\nI have been set free\n\n[Bridge]\nThe earth shall soon dissolve like snow'
        },
        {
          h: 'Section hotkeys',
          p: 'On the Presentation screen, press a section’s key to send the first slide of that section in the open presentation live: V for Verse, 1 to 4 for Verse 1 to 4, C for Chorus, B for Bridge, P for Pre-Chorus, T for Tag, I for Intro, E for Ending and O for Outro. Change them in Settings → Songs & lyrics.',
          list: [
            'Section hotkeys turns them all on or off.',
            'Under Groups, click Set beside a section and press the new key; Backspace or Delete sets it to Off, and Esc cancels.',
            'The checkbox at the end of a row turns that key on or off, and the color sets the section’s label color.',
            'Reset groups restores the default keys and colors.'
          ],
          note: 'Section keys come before the Presentation screen’s own letter keys, so while E is the Ending key, use Ctrl+E (⌘E on Mac) to open the slide editor.'
        },
        {
          h: 'Following the singing',
          p: 'While Auto in the header runs the service, with a schedule loaded, the app puts up the slide being sung and keeps its place through verses and repeated choruses. It follows the presentation or playlist linked to the session, and nothing outside it. The rest of a playlist, such as a sermon or the announcements, is followed as it is spoken.',
          list: [
            'It looks for songs during sessions of the type Songs, and when it hears singing in any other.',
            'Link one in the session’s Presentation or playlist, on the Schedule screen.',
            'A song you put up yourself is followed from its first words.',
            'With an AI provider set up, it asks the AI when it cannot tell which song is being sung.',
            'A song slide comes down about 45 seconds after the singing stops.',
            'While a verse is on the screens, song slides wait.'
          ]
        },
        {
          h: 'Before the service',
          steps: [
            'Put every song for the day in a playlist, and choose it under Presentation or playlist on each singing session.',
            'Make the lyrics match what your choir sings, including the language and the repeats.',
            'On the Schedule screen, check that each singing session has the type Songs.'
          ]
        },
        {
          h: 'When it follows the wrong song',
          list: [
            'Click the right slide. The app follows on from the song and slide you put up.',
            'Press F2 to take the slide down and leave any background up.',
            'Afterwards, check that the right song was in the playlist and whether the two songs share lines.'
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
          p: 'The dock is at the bottom of the Presentation and Bible screens, the same one on both; drag the divider up for more room. Its sidebar lists All media, your shelves, Stock and Video inputs; the sidebar button hides it, and the arrows go back and forward between places.',
          list: [
            'Add media, at the bottom, or files dragged from your desktop onto the dock, add pictures and video to the open shelf, after the files already on it.',
            'The + beside the shelves makes a new one. Right-click a shelf to Rename or Delete it; its files stay in All media.',
            'Filter, at the bottom, narrows the tiles by name. The Grid and List buttons and the size slider change the view.',
            'Drag a box across the empty space to select the tiles it touches. Ctrl-click (⌘-click on Mac) adds or removes a tile, Shift-click selects a range, and Ctrl+A (⌘A) selects the whole shelf. Esc, or a click on empty space, clears the selection.',
            'Drag a tile onto a shelf to move it there, onto the slides to add it, or along a shelf to reorder it. Dragging a selected tile takes the whole selection.'
          ],
          note: 'The dock holds what you add to it. Pictures and videos added in the slide editor, with Insert media, for a slide’s action or as a theme’s background belong to what uses them and are not listed here.'
        },
        {
          h: 'Deleting media',
          p: 'Press Delete, or choose Delete on a tile’s right-click menu. On Mac, press ⌘⌫, or ⌫ for tiles picked with ⌘ or Shift.',
          list: [
            'Delete cue: removes it from the dock. Slides, themes, props, macros and timers that use the file keep it.',
            'Move to Recycle Bin (Trash on Mac and Linux): removes the file everywhere. Restore it from there to bring it back.',
            'Unused files show only Move to Recycle Bin.',
            'Live media cannot be moved to the Recycle Bin. Clear it first.'
          ]
        },
        {
          h: 'Clean up media',
          p: 'Settings → General → Storage → Find unused media lists files that are not in the dock and not used anywhere, largest first.',
          steps: [
            'Clear the checkbox of any file you want to keep.',
            'Click Move to Recycle Bin.',
            'Empty the Recycle Bin to free the space.'
          ],
          note: 'Files marked Used before the last restore are not selected. They belong to the library you replaced.'
        },
        {
          h: 'Tile options',
          p: 'Right-click a tile, or a selection:',
          list: [
            'Send to media layer, or Clear media layer when it is on screen.',
            'Add as slide.',
            'Fit: Scale to Fit, Scale to Fill (the default), Stretch to Fill, Scale + Blur, or Custom Fit…, which sets Scale, X and Y.',
            'Move to: a shelf, or Unfiled to take it off its shelf.',
            'Show in folder, Open media library… and Delete.'
          ]
        },
        {
          h: 'The media layer',
          p: 'Click a tile to send it to the media layer, under the slides. A background stays up while slides and verses change on top of it, and its tile is outlined in red while it is on screen. Video on the media layer loops, with the Sound and volume you last set; the media controls change them.',
          list: [
            'Clear media (F3), beside Clear all above the Program preview, takes the media down and leaves the slide. Clear all (F1) takes everything down.',
            'Or right-click the live tile and choose Clear media layer.',
            'A slide can also put media up as it goes live: see Slide actions.'
          ]
        },
        {
          h: 'Media controls',
          p: 'Above the Audio, Messages, Props, Stage, Timer and Macros tabs, the media controls show the video on the media layer, how far it has played and how long it is. Every audience screen and the browser display follow them. Drag the line above the tabs to make them taller or shorter.',
          list: [
            'Play and pause, Restart, and back or forward 10 seconds.',
            'Drag the position bar to go to any point in the video.',
            'Loop plays it again from the start when it ends; turn it off to play it once.',
            'Sound plays its sound on the audience screens, at the volume beside it. Previews and stage screens stay silent. The next video plays with the same Sound and volume.',
            'With no video on the media layer, the controls show Video on the slide when the live slide has a video, and Sound and volume change its sound.',
            'The × takes the media down, as Clear media does.'
          ]
        },
        {
          h: 'Large videos',
          p: 'A video larger than 1080p plays on the screens from a lighter copy that AutoSermon makes in the background, about a minute for a few minutes of 4K. The file in your library stays as it is. Until the copy is ready the original plays, and a video already on the screens moves to its copy at the start of its next loop.',
          list: [
            'Settings → Outputs → Screens → Video → Playback size: 1080p (the default), 720p for a computer that struggles with 1080p, or Original to play every file as it is.',
            'Making copies needs a one-time download of the tool that makes them, the same one streaming uses, so the first copy needs an internet connection.',
            'A video whose picture stops moving on a screen is started again where it was.'
          ]
        },
        {
          h: 'Media as slides',
          p: 'Drag a tile onto the slides, or right-click it and choose Add as slide, to add it to the open presentation as a full-screen slide. + Add content → Media, or Insert media on the slide grid’s right-click menu, opens the media window instead:',
          list: [
            'Upload: files from this computer.',
            'Media library: files already in AutoSermon.',
            'Network: an address to open on a phone or another device on the same network, to upload from it. If the upload page is off, press Turn on.',
            'Web: a YouTube or Vimeo link, or a direct link to a video or image file.'
          ]
        },
        {
          h: 'Stock images and video',
          steps: [
            'Click Stock in the dock’s sidebar.',
            'Choose Stills or Motion, then search or click one of the suggested words.',
            'Hover a result to see its author and license, and click it to download it into All media.'
          ],
          note: 'Stock needs an internet connection.'
        },
        {
          h: 'Supported files',
          p: 'Files are copied into the media library, so the original can be moved or deleted.',
          list: [
            'Images: PNG, JPG, GIF, WebP, AVIF and BMP.',
            'Video: MP4, M4V, MOV and WebM.',
            'Audio: MP3, M4A, AAC, WAV, OGG and FLAC. They play from the Audio tab (see Audio) and do not show in the dock.'
          ],
          note: 'AVI, MKV, MPEG, WMV, HEIC and TIFF files do not play and are not added. Convert them to MP4, WebM, JPG or PNG first.'
        }
      ]
    },

    /* -------------------------------------------------------------- audio */
    {
      id: 'audio-tab',
      title: 'Audio',
      crumb: 'Slides and songs / Audio',
      lede: 'Play music and other audio files from the Audio tab, out of this computer, above everything on the screens.',
      sections: [
        {
          h: 'The Audio tab',
          p: 'The Audio tab is the first tab on the right of the Presentation and Bible screens, before Messages, Props, Stage, Timer and Macros. It lists the audio files in the media library, A–Z.',
          list: [
            'The + adds audio files from this computer. Files dragged from your desktop onto the list are added too.',
            'Filter narrows the list by name.',
            'Right-click a track to Play it, Pause or Resume the one playing, Rename it or Delete it. Delete asks as it does in the media dock (see Deleting media).'
          ]
        },
        {
          h: 'Playing',
          p: 'Click a track to play it from the start. Click the one playing to pause it, and again to carry on. The playing track is outlined in red, and dashed while it is paused.',
          list: [
            'The list as it is shown is the queue: when a track ends the next one plays, and Next and Previous move through it. A filter makes the queue just the tracks it shows.',
            'Previous starts the track again; in its first 3 seconds it goes to the one before.',
            'Repeat goes round to the first track at the end of the list. With it off, the audio stops there.',
            'Drag the position bar to go to any point in the track, and the volume slider to set how loud it plays.'
          ]
        },
        {
          h: 'Where it plays',
          p: 'Audio plays out of this computer’s sound output, the one the sound desk takes, and never from the screens. It is the audio layer, above the messages.',
          list: [
            'Clear audio (F5), above the Program preview, or Clear on the Audio tab, stops it. Clear all (F1) stops it too.',
            'A slide can stop it as it goes live: Add action → Clear → Audio (see Slide actions).'
          ]
        }
      ]
    },

    /* ---------------------------------------------------------- importing */
    {
      id: 'importing',
      title: 'Importing',
      crumb: 'Slides and songs / Importing',
      lede: 'Bring in a ProPresenter library, PowerPoint decks, lyrics and text, whole services, and AutoSermon files.',
      sections: [
        {
          h: 'ProPresenter library',
          p: 'Settings → Integrations → ProPresenter import reads a ProPresenter workspace: the folder holding Libraries, Media and Playlists. It opens Documents/ProPresenter when that folder exists; otherwise click Browse. Rescan reads the folder again. ProPresenter does not need to be installed.',
          steps: [
            'Under Libraries, choose the libraries to import. A library called Songs brings in the words, which take your default theme; the others keep the design they have in ProPresenter. All and None select every one or none.',
            'Under Media, choose any media folders to copy into the media dock. They start off, and each shows its size.',
            'Under Playlists, All rebuilds every playlist in AutoSermon; None leaves them out.',
            'Click Import. Stop ends it early, and what was imported so far is kept.'
          ]
        },
        {
          h: 'What the ProPresenter import brings',
          list: [
            'Each library becomes a library folder of the same name.',
            'Songs come in as words, with their ProPresenter sections.',
            'The other libraries come in as they were designed: every picture, video, text box and shape is a layer in its own place, and text keeps its font, size, color, alignment, spacing, outline and shadow. Edit them in the slide editor like any slide.',
            'A cue’s media action, such as a background behind announcement slides, becomes that slide’s Media action.',
            'Media folders you choose are copied into the media dock, each on a shelf named after the folder.',
            'Playlists are rebuilt from the imported presentations, so import their libraries too.'
          ],
          note: 'Importing again updates only what changed in ProPresenter. One you edited in AutoSermon is replaced if its ProPresenter file has changed since.'
        },
        {
          h: 'After a ProPresenter import',
          p: 'The Import card shows how long it took and what changed: Presentations, Folders, Slides, Media and Playlists, as added, updated or unchanged. Anything to check is listed under them, such as pictures that could not be found in the Media folder, or playlist entries that point at a library you did not import.'
        },
        {
          h: 'PowerPoint',
          p: '+ Add content → Import PowerPoint… takes .pptx, .ppsx, .ppt and .pps files. Pick the files, then choose how the slides come in, the folder, and a playlist if you want one:',
          list: [
            'Images: each slide is a picture, exactly as PowerPoint shows it. This needs PowerPoint on the computer, on Windows or a Mac.',
            'Editable slides: text, pictures, shapes, tables, backgrounds and videos are layers you can change in the slide editor. Charts and animations are left out, 3D and glow effects are not drawn, and a font this computer does not have is replaced, so check the deck before the service. The slides keep the deck’s design on every screen, whatever theme the screen has, until you give the presentation a theme.',
            'Text only: the words of each slide, in one text box in your default theme. A slide with no words is left out.'
          ],
          note: 'On a Mac, the first import as images asks to let AutoSermon control PowerPoint: choose Allow. If it was refused, turn on Microsoft PowerPoint under AutoSermon in System Settings → Privacy & Security → Automation.'
        },
        {
          h: 'Notes, hidden slides and old PowerPoint files',
          list: [
            'Each slide’s words and speaker notes go into its notes, which Auto uses to follow the deck as it is preached.',
            'Hidden slides are left out.',
            '.ppt and .pps files need PowerPoint on Windows. Anywhere else, save them as .pptx first.'
          ]
        },
        {
          h: 'Text and lyrics',
          p: '+ Add content → Import text… (Shift+I) turns pasted text, or a dropped .txt or .md file, into slides. Choose a new presentation or the open one under Import into, check the Preview, and click Import. The next time it opens on the choices you made.',
          list: [
            'With No template, Lines per slide sets how many lines go on each slide. A blank line, or a section name such as [Chorus] on its own line, also starts a new slide. With No limit, a slide runs to the next blank line.',
            'Lyrics start at 2 lines per slide, and other text at No limit.',
            'Other templates, set up in Settings → Text import templates, split text other ways. An AI template needs an AI provider, and Preview with AI to show its slides.',
            'Section names such as [Chorus] or Verse 2: on their own line become the slides’ sections.'
          ]
        },
        {
          h: 'AI slide builder',
          p: 'AI slide builder, above the slides, turns notes, an outline or an announcement into slides with your AI provider.',
          steps: [
            'Click AI slide builder. It opens with an AI template chosen, such as Sermon Notes.',
            'Paste the text.',
            'Press Preview with AI and check the slides.',
            'Choose where they go under Import into, and click Import.'
          ],
          note: 'It needs an AI provider: AutoSermon Cloud when you are signed in, or your own in Settings → AI providers.'
        },
        {
          h: 'A whole service',
          p: '+ Add content → Import a service… reads a Sunday’s run sheet and song sheets together, as PDF, Word, text, Markdown or CSV. It makes a playlist for each service with its songs in order, and an order of service that points at them.',
          note: 'A run sheet laid out as a table is read as it is. One written as a list, or a PDF whose table did not come through, needs an AI provider.'
        },
        {
          h: 'AutoSermon files',
          p: 'File → Import… (Ctrl+O, ⌘O on Mac) opens any AutoSermon file. Every import is a new copy, so importing the same file twice gives you two.',
          list: [
            '.assvc: a whole service, with its playlist, presentations, themes, media and order of service. File → Export… (Ctrl+Shift+E, ⇧⌘E on Mac) saves the open playlist as one.',
            '.asitem: one presentation, from Export… under ··· above the slides or on its right-click menu.',
            '.astheme and .astpl: a theme or a text import template, exported from Settings → Themes and Settings → Text import templates.',
            '.assched: an order of service. .aslayout: a scripture or AI notes theme from an earlier version, which comes in as a theme.',
            '.asbak: the whole library, from File → Back Up… (⌥⌘B on a Mac).',
            '.asbible: a Bible translation, imported on the Import tab of the Bible translations window rather than here.'
          ],
          note: 'Opening a .asbak with Import adds it alongside your library. To replace the library with it, use File → Restore from Backup….'
        }
      ]
    }
  ]
}
