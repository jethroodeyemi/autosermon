import type { DocGroup } from '../content'

export const OUTPUTS: DocGroup = {
  name: 'Screens and outputs',
  items: [
    {
      id: 'screens',
      title: 'Screens',
      crumb: 'Screens and outputs / Screens',
      lede: 'Send the program to every screen connected to the computer, and control each screen on its own.',
      sections: [
        {
          h: 'Every monitor is an output',
          p: 'Each connected monitor is an output, listed on the Display card in Settings → Outputs → Screens. The first is called Main screen; type in an output’s name field to rename it.',
          list: [
            'Enabled: whether this screen shows the program when you go live.',
            'Display: the monitor it fills. Pick automatically takes a free monitor, and No free display shows when there is none. Movable window turns the output into a placeholder.',
            'Output target: Full, or a part of the monitor, for a video wall processor or a splitter that feeds several screens from one cable (see Several screens on one output).',
            'Type: Audience shows the program to the congregation. Stage shows a stage layout to the people on the platform, chosen under Stage layout (see Stage screens). Live shows the picture of the Live page, chosen under Source (see Video out, in The Live page).',
            'Background: the color behind everything on an audience screen, black until you choose one. Clear puts it back to black. A video switcher can key out a green one.'
          ],
          note: 'With two or more monitors connected, the output on the screen AutoSermon runs on starts switched off each time the app opens. Switch it on under Enabled to show the program there too.'
        },
        {
          h: 'Telling the monitors apart',
          p: 'The map at the top of the Display card shows the monitors as the computer arranges them, each in its own color with its number, name and size. A monitor showing the program is tagged LIVE.',
          list: [
            'Identify, at the top of the Display card, shows each monitor its number, color and the name of its screen for five seconds, the way ProPresenter does, so you can see which cable goes where.',
            'A monitor no screen is set to says Not used.'
          ]
        },
        {
          h: 'Right-click a screen',
          p: 'Right-click an output, or its tile at the top of the Display card, for:',
          list: [
            'Edit “<screen>” stage layout…, on a stage screen.',
            'Turn off or Turn on.',
            'Remove placeholder, on a placeholder, or Remove screen, on a screen whose monitor is unplugged.'
          ]
        },
        {
          h: 'Several screens on one output',
          p: 'One cable can carry two, three or four screens side by side, each with its own look.',
          steps: [
            'Under the monitor’s output, set Output target to 2 × 1, 3 × 1 or 2 × 2. For a part of any other size, choose Custom and type its position and size.',
            'Under Alignment, choose the part this output fills.',
            'Click Add output at the top of the Display card. The new output takes the next free part.'
          ]
        },
        {
          h: 'Placeholders',
          p: 'Add placeholder creates an output in a window with no monitor behind it. Move and resize it like any window, and choose its shape under Size.',
          list: [
            'Ask the assistant to set up sample screens for four placeholders: Stage and Confidence monitor are stage screens on the Current & next layout, Livestream has the Lower third themes on a green background for keying, and Audience has the Clean theme with the Upper half scripture and AI notes themes. Asking again updates those four, found by name, rather than adding more.',
            'A placeholder is removed with Remove beside its name. A monitor’s output can only be switched off, or removed once its monitor is unplugged (see Plugging and unplugging monitors).'
          ]
        },
        {
          h: 'Going live',
          p: 'You can send slides and verses while the screens are off. The Program preview shows them and a video’s sound plays, so you can test before the screens are connected, but the screens stay dark until you turn them on. The header has a switch for each kind of screen: Audience and Stage.',
          steps: [
            'Click Audience in the header, or press Ctrl+Enter (Cmd+Enter on a Mac). The button fills in. Each audience screen that is switched on opens full screen on its monitor, and each placeholder opens in its window.',
            'Click Stage to turn the stage screens on. It works on its own, so the platform can see the clock before the congregation sees anything.',
            'Click a filled-in button to turn those screens off.'
          ],
          note: 'Output → Audience On, Audience Off, Stage On and Stage Off in the menu bar do the same. To switch off one screen from the screen itself, move the mouse over it and press Esc, or click the ✕ that appears.'
        },
        {
          h: 'Screens on at launch',
          p: 'The audience and stage screens come on as AutoSermon opens when a screen that is switched on is on another monitor or is a placeholder, so they are ready before the service. They never come on over the only monitor there is.',
          list: ['To open with the screens off, turn off Screens on at launch on the Output card in Settings → Outputs → Screens.']
        },
        {
          h: 'The Program preview',
          p: 'The Program preview, on the Presentation and Bible screens, shows what is on the screens.',
          list: [
            'The button at the bottom right chooses what the preview shows: All outputs tiles every screen, or pick one. The switch beside a screen, or beside Web display, turns it on or off. Output settings… opens Settings → Outputs.',
            'The button beside it switches looks (see Looks).',
            'Right-click the preview to clear a layer or open Output settings….'
          ]
        },
        {
          h: 'Clearing the screens',
          p: 'The program has six layers, bottom to top: video input, media, the slide or verse, props, messages and audio. Clear all, above the Program preview, takes them all down; the icons beside it clear one layer each and are lit while their layer has something on it. Right-click the preview for the same choices.',
          list: [
            'Clear all (F1): every layer. Output → Clear Output (Ctrl+Shift+X) does the same.',
            'Clear slide (F2): the slide or verse. The background stays.',
            'Clear media (F3): the background. The slide stays.',
            'Clear props (F4), Clear audio (F5): the track from the Audio tab, and Clear messages (F6).',
            'Clear video input (Shift+V): the camera beneath the media (see Video inputs).',
            'For a black screen, use Clear all. Turning Audience off closes the screens instead, and a projector then shows the computer’s desktop.',
            'Clear after, on the Automatic slides card in Settings → Outputs → Screens, takes down what the app put up by itself (verses, AI notes, song lines) once it has sat unchanged for that many seconds: 120 by default, 0 to turn it off. What you put up yourself stays.',
            'Playback size, on the Video card in Settings → Outputs → Screens, is the largest video the screens play: a larger one plays from a lighter copy (see Media).'
          ]
        },
        {
          h: 'Themes for each screen',
          p: 'Each audience screen sets verses and AI notes in themes of its own, and can restyle slides with a theme. Slides appear as designed unless the live look gives the screen a Theme (see Looks).',
          list: [
            'Default themes, in Settings → Outputs → Screens, sets the Scripture and AI notes themes for every screen set to Default. Each menu lists your categories, then the themes in each.',
            'To give one screen its own themes, and choose the text boxes the verse, reference and note go in, use the Looks card (see Scripture and AI notes).',
            'To edit one of these themes, choose it under Themes ▾ → Theme in the header, or in Settings → Themes.',
            'To check every screen at once, choose All outputs in the menu under the Program preview.'
          ]
        },
        {
          h: 'Plugging and unplugging monitors',
          list: [
            'A screen whose monitor is unplugged stays in Settings → Outputs → Screens as a tile marked Disconnected. It keeps its name, themes, layers and place in every look, and opens nowhere else. The other screens carry on.',
            'Plug the same monitor back in, even after a restart, and the screen picks up where it left off. Each screen knows its monitor by name, size and place in the computer’s display arrangement, so with one monitor missing the others still show their own screens.',
            'A different monitor gets a screen of its own. A monitor plugged in while the output is on arrives switched off, with a message saying so; switch it on under Enabled.',
            'To remove a screen whose monitor is gone for good, right-click its tile and choose Remove screen.'
          ]
        }
      ]
    },
    {
      id: 'inputs',
      title: 'Video inputs',
      crumb: 'Screens and outputs / Video inputs',
      lede: 'Show a camera or a capture card live on the screens, beneath the media or inside a slide.',
      sections: [
        {
          h: 'Adding a camera',
          p: 'Cameras and capture cards plugged into this computer are set up in Settings → Inputs → Video. Each one shows a live preview.',
          steps: [
            'Press Add video input.',
            'Name it, such as Pulpit camera, and choose its device.',
            'Choose the Resolution asked of it: Auto, 720p, 1080p or 4K, and 30 or 60 fps.',
            'Choose the sound that plays with it: No sound, or one of the audio inputs below.',
            'Turn on Mirror for a camera facing the speaker, to flip it left to right.'
          ],
          note: 'A device that is unplugged keeps its place and shows as not connected. Plug it back in and it is used again.'
        },
        {
          h: 'Framing and Auto framing',
          p: 'Each video input has its own framing, below its settings, and every screen, the stream and the previews show the shot it makes. Use it for a camera set too wide, so the speaker fills the picture rather than standing small in it.',
          list: [
            'Zoom zooms into the picture, up to 4×. Pan and Tilt choose which part of it shows. Reset shows the whole picture again.',
            'Auto framing keeps the person in the middle of the shot as they move, as a camera operator pans: it follows the first person it finds, the largest nearer the middle, and keeps to them when others are in the picture.',
            'Zoom in to give Auto framing room to move. In a narrow box, such as a camera beside a slide, it can move the shot even at 1×.',
            'If the person is lost for a moment, the shot waits. After a few seconds it goes back to the Pan and Tilt set, until someone is found again.',
            'Auto framing runs only while the input is on show somewhere, and the line beside the switch says what it is doing: Following, or Looking for a person.'
          ],
          note: 'Auto framing downloads its person detector the first time it is turned on. A video input layer’s own Framing, in the slide editor, frames this shot again inside its box.'
        },
        {
          h: 'Audio inputs',
          p: 'Settings → Inputs → Audio lists the sound inputs a video input can take its sound from, such as the capture card’s own audio or a line from the sound desk. Press Add audio input and choose its device.',
          list: ['A video input’s sound plays out of this computer while the video input is up, and stops when it comes down.', 'Removing an audio input leaves the video inputs that used it with no sound.']
        },
        {
          h: 'On the screens',
          p: 'Click Video inputs in the media dock’s sidebar, then click a camera to put it on the video input layer, beneath the media, on every audience screen. Its tile is tagged LIVE while it is up.',
          list: [
            'A picture or video on the media layer covers it, and so does a slide with a background of its own. Use a slide with no background to show words over the camera.',
            'Clear video input (Shift+V), above the Program preview, takes it down. So does Clear video input on the tile’s right-click menu, and Clear all.',
            'To leave it off one screen, untick Video input for that screen on the Looks card in Settings → Outputs → Screens.'
          ]
        },
        {
          h: 'In a slide or a theme',
          p: 'In the slide editor, the Video input tool (the camera icon), or Add video input on the canvas’s right-click menu, adds a Video input layer. Choose the camera and how it fits in the Layer tab: Scale to Fill, Scale to Fit or Stretch to Fill.',
          list: [
            'Added in a theme, the camera shows on every slide that takes the theme, such as a picture-in-picture beside the words.',
            'Border puts a frame round it, and Framing (Zoom, X % and Y %) zooms and moves the picture in its box, to frame the speaker.',
            'Slide thumbnails show where the camera goes, with its name, rather than the picture itself.'
          ]
        }
      ]
    },
    {
      id: 'looks',
      title: 'Looks',
      crumb: 'Screens and outputs / Looks',
      lede: 'Save what every audience screen shows as a look, and switch every screen to another look at once.',
      sections: [
        {
          h: 'What a look holds',
          p: 'For each audience screen, a look keeps the layers it shows and the themes it uses.',
          list: [
            'Layers: Messages, Props, Slides, Media and Video input. Slides includes scripture and AI notes.',
            'Theme: As designed, or a theme that restyles every slide on that screen.',
            'Scripture: Default, or the theme verses are set in on that screen. Verse and Reference, under it, choose the theme’s text boxes they go in (see Scripture and AI notes).',
            'AI notes: Default, or the theme AI notes are set in, with Note and Label under it.',
            'Stage screens show their stage layout and are not part of a look. Neither is a screen’s Background color.'
          ],
          note: 'The first look is called Default and holds the screens as they were. The web display shows the layers of the screen it mirrors.'
        },
        {
          h: 'Making and editing looks',
          p: 'Looks are on the Looks card in Settings → Outputs → Screens. The screens run across the top, and the layers and themes down the side.',
          steps: [
            'Press New look, name it, such as Worship, and press Create. It starts as the screens are now.',
            'Choose a look in the list to edit it. Tick the layers each screen shows and choose its themes. Each theme menu lists your categories, then the themes in each.',
            'Press Use this look to put it on the screens. The look on the screens is marked Live.'
          ],
          list: [
            'Changes to the live look show on the screens at once. Changes to another look wait until it is used.',
            'A screen’s themes changed elsewhere, such as by the assistant, change the live look too.',
            'Rename, Duplicate and Remove work on the look shown. The screens need one look, so the last one cannot be removed. Removing the live look puts the first one left on the screens.'
          ]
        },
        {
          h: 'Switching looks',
          list: [
            'Under the Program preview, the button with the live look’s name lists every look. Edit looks… opens Settings → Outputs.',
            'Output → Looks in the menu bar, with Edit Looks… at the end.',
            'From a slide: right-click it, choose Add action → Look and pick the look. The screens switch when the slide goes live.'
          ]
        }
      ]
    },
    {
      id: 'layouts',
      title: 'Scripture and AI notes',
      crumb: 'Screens and outputs / Scripture and AI notes',
      lede: 'Set verses and AI notes in themes, choose the text boxes they go in on each screen, and put a timer on the screens that need one.',
      sections: [
        {
          h: 'Verses and notes in themes',
          p: 'Verses and AI notes are set in themes, as slides are, and edited in the same theme editor. A theme can hold anything a slide can: a panel behind the verse, a camera beside it, a logo, words that build in. Stage screens use stage layouts instead (see Stage screens).',
          list: [
            'Each audience screen sets verses in one theme and AI notes in another, chosen in its look (see Looks). A screen set to Default uses the Default themes in Settings → Outputs → Screens.',
            'Built in, in the Scripture category: Full screen, Lower third, Upper half, Left aligned and Minimal. In AI notes: Lower third, Full screen, Upper half and Quote. Screens start on Full screen for scripture and Lower third for AI notes.',
            'None of them has a background, so the media layer, or the screen’s own color, shows behind the words.',
            'Any theme can set verses or notes, not only these.',
            'To edit one, choose it under Themes ▾ → Theme in the header, or in Settings → Themes.'
          ]
        },
        {
          h: 'Verse and Reference',
          p: 'On the Looks card, under each screen’s Scripture theme, Verse and Reference choose which of the theme’s text boxes the verse and its reference go in. Each menu shows the theme with that box highlighted.',
          list: [
            'Left as they are, the verse goes in the theme’s Text box and the reference in its box named Reference.',
            'In a theme with no Reference box, or with Verse and Reference in the same box, the reference shows under the verse.',
            'Reference: None shows the verse alone. A licensed translation still shows its name after the verse.',
            'Choosing another theme puts Verse and Reference back to the boxes named for them.',
            'Under AI notes, Note and Label do the same for a note: the note goes in the Text box, and its label, such as Key point, in the box named Title. A theme with no Title box, or Label: None, shows the note alone.'
          ]
        },
        {
          h: 'How verses read',
          p: 'Settings → Bible & AI → General sets how verses read on every screen:',
          list: [
            'Verse numbers: Superscript, Inline or Hidden. Every verse is numbered, a single verse too.',
            'Show translation: the translation after the reference, such as John 3:16 (KJV). A licensed translation always shows its name.',
            'New words, in the theme editor’s Animations, sets how one verse gives way to the next in the same box: Cut, Cross-fade, or Exit, then entrance. The built-in scripture and AI notes themes cross-fade.'
          ]
        },
        {
          h: 'Moving to another theme',
          p: 'A reading can move to another theme once it has been up a while, such as full screen as it is read out, then beside the camera. In the theme editor’s Slide tab, choose a theme under Then move to and set After (s).',
          list: [
            'A reading is the verses read one after another in a chapter. The time counts from its first verse, so later verses stay in the second theme, and the next reading starts in the first again.',
            'It moves once: the second theme’s own Then move to is not followed.',
            'Every screen that sets verses in the first theme moves.'
          ]
        },
        {
          h: 'Scripture themes from before',
          p: 'Each scripture and AI notes theme from an earlier version is now a theme with the same name and look, in the Scripture or AI notes category. Every screen and look that used one uses it still.',
          list: [
            'Show verse number and Show translation name are now Verse numbers and Show translation in Settings → Bible & AI → General, taken from the scripture theme the screens used by default.',
            'Fade when content changes is now the theme’s New words: Cross-fade where it was on, Cut where it was off.',
            'A hidden region is a text box at 0% opacity.',
            'Show AI note type is a box named Title above the note.'
          ]
        }
      ]
    },
    {
      id: 'props-messages',
      title: 'Props and messages',
      crumb: 'Screens and outputs / Props and messages',
      lede: 'Put lower thirds, tickers and notices over whatever is on the screens, and take them down when you choose.',
      sections: [
        {
          h: 'Props',
          p: 'A prop is a design that sits above the slides: a lower third, an announcements bar, your church’s name in a corner. Props are in the Props tab under the Program preview, on the Presentation and Bible screens.',
          list: [
            'Click a prop to put it up, and again to take it down. Several can be up at once; the last one put up is on top.',
            'A red outline means it is on the screens. A dashed outline means it is up but the output is off.',
            'Right-click a prop to show or hide, edit, duplicate, rename or delete it. + makes a new prop and opens the Props editor.',
            'Filter finds a prop by name. The buttons beside it switch between a grid and a list, and Clear takes every prop down.',
            'Transition, under the props, sets how they come up and go: None, Fade, Slide, Wipe, Zoom or Blur, how long it takes and, for Slide and Wipe, the side it comes from. A preview plays the one chosen. A prop with its own animations uses those instead.',
            'New libraries start with Announcement ticker, Lower third, Corner tag, Countdown, Website and Title card.'
          ],
          note: 'Props stay up when slides change and when the screens clear by themselves. Click the prop, or use Clear, Clear props (F4) or Clear all, to take it down. A slide action can take one down too.'
        },
        {
          h: 'Designing a prop',
          p: 'The Props editor is the slide editor on one slide. The checkerboard shows where the slides and media show through.',
          list: [
            'The list on the left holds every prop. Click one to switch to it, or press New prop.',
            'Save (Ctrl+S) writes the prop. If it is up, the screens show the change.',
            'Settings → Themes → Props lists every prop, with new, edit, duplicate, rename and delete.'
          ]
        },
        {
          h: 'Scrolling text',
          p: 'Any text box on a slide or a prop can scroll. Select it and turn on Scrolling in the Text tab.',
          list: [
            'Direction: left, right, up or down.',
            'Start: Off screen scrolls in from the edge; On screen starts in view.',
            'Speed: how fast it moves.',
            'Feather left and right (top and bottom for up or down): fade the text at each end, as a percentage of the box.',
            'Repeat: another copy follows each one, Gap pixels behind.',
            'Replace line returns: sideways text becomes one line, with the separator between the lines.'
          ]
        },
        {
          h: 'Messages',
          p: 'A message is a line shown over everything else: a car with its lights on, a parent wanted in the nursery. Messages are in the Messages tab, beside Props.',
          list: [
            'Show puts a message up, and Hide takes it down. Several can be up at once, above the props.',
            'Click a message to open it: name, text, theme, a field for each fill-in, and Dismiss. Opening one does not put it up.',
            'Add token puts a fill-in in the text: any of your timers, Clock (time of day), or Fill-in… for one you name, such as {Child}. Type its value before you click Show; the last value is kept.',
            '{Timer} is the Session timer. A message with it shows the timer under its text, with Reset and Start, and its type and time under the arrow. Set it there, for example Countdown to time 10:00 for “The service begins in {Timer}”. {Timer: Name} shows the timer of that name.',
            'Dismiss: Manually stays up until you take it down; After takes it down after that many seconds.',
            'Update shows new values on a message that is already up.',
            'Transition, under the messages, sets how they come up and go. It has the same choices as the one under the props, and is set separately.',
            'Right-click a message to show or hide, edit, edit its theme, duplicate, rename or delete it. + makes a new one, Filter finds one by name or text, and Clear takes every message down.',
            'New libraries start with Announcement, Nursery call and Starting soon.',
            'Message themes are in Settings → Themes → Messages. Tick Message text goes here on the text box that holds the words. New libraries start with Bottom ticker, Top banner, Corner notice and Alert.',
            'Phone page lists the message on the messages page for phones (see Web display and phone pages).'
          ],
          note: 'A message set to Manually stays up until you press Hide, or use Clear, Clear messages (F6) or Clear all. A slide action can take one down too.'
        }
      ]
    },
    {
      id: 'stage-screens',
      title: 'Stage screens',
      crumb: 'Screens and outputs / Stage screens',
      lede: 'Show the people on the platform the slide now and next, the clock, the timer and a message only they can see.',
      sections: [
        {
          h: 'Making a stage screen',
          steps: [
            'Open Settings → Outputs → Screens.',
            'Under the screen that faces the platform, set Type to Stage.',
            'Choose its Stage layout.',
            'Click Stage in the header to turn the stage screens on.'
          ]
        },
        {
          h: 'Stage layouts',
          p: 'A stage layout arranges what a stage screen shows. New libraries start with Current & next, Pictures, Words only and Countdown.',
          list: [
            'To edit one, open the Stage tab beside Props and Messages and click Edit, or go to Settings → Themes → Stage, where + New layout makes one. Any layout can be renamed or deleted, the ones that come with AutoSermon too, except the last one.',
            'Add objects from the toolbar: Current slide (text, picture or notes), Next slide (text or picture), Clock, Timer, Stage message, Presentation name, Group, Text and Output. With a verse up, next is the verse after it. An Output object shows another screen, live, as it shows.',
            'Current slide and Next slide pictures use an audience screen’s theme and look: the first screen that is on, or the one chosen under Screen.',
            'Drag an object to move it and its handles to resize it. It snaps to the edges and center of the stage and of the other objects; hold Alt (⌥ on Mac) to move it freely. Shift-click or Ctrl-click selects several, and so does dragging a box across them from an empty part of the stage. Drag a row in Objects to put it in front of or behind another; the eye hides it.',
            'The inspector’s Shape tab sets the position, size, rotation, opacity, fill, border, shadow and corners, and the object’s own options: the Clock and Timer formats, which timer a Timer shows, its Overrun color and Show name, the screen an Output object shows, and the Screen of a slide picture.',
            'Visibility, on the Shape tab, shows an object only when its conditions are met, such as the stage message having text or a timer running.',
            'The Text tab sets the font, size, color, alignment, outline and shadow.',
            'The slide editor’s keys work here: Delete, Ctrl+C, X, V and D, Ctrl+Z and Ctrl+Y, Ctrl+A, the arrows to nudge, Ctrl+S to save. Done saves and closes; the ⋯ menu has Save and Discard changes.',
            'To switch a stage screen’s layout during a service, click the arrows beside it in the Stage tab and pick a layout. Edit layout… is at the end of that list.'
          ]
        },
        {
          h: 'Stage message',
          steps: [
            'Open the Stage tab beside Props and Messages.',
            'Type the message, up to 500 characters, and click Show or press Ctrl+Enter. Show again changes it while it is up.',
            'Click Hide to take it down.'
          ],
          list: [
            'The words stay in the box after a restart, ready to show again.',
            'To show one by itself, such as Time up when a timer ends, add it to the timer: in the Timer tab, open the timer, press + Add action and choose Stage message… (see Timer actions, in Schedule and timers). It comes down when the timer is reset or the next session starts.'
          ],
          note: 'The message shows only on stage screens whose layout has a Stage message object. Its box flashes a few times when the message goes up or changes; turn this off, or change the color, with Flash when shown in the stage layout editor.'
        },
        {
          h: 'A multiview of your own',
          p: 'All outputs, under the Program preview, tiles every screen. To watch only some of them, arranged and sized your way:',
          steps: [
            'In Settings → Outputs → Screens, click Add placeholder and set its Type to Stage. Turn off Enabled if it needs no window.',
            'Give it a stage layout with an Output object for each screen you want, and pick the screen for each in the inspector.',
            'Choose the placeholder in the menu under the Program preview.'
          ]
        }
      ]
    },
    {
      id: 'browser-display',
      title: 'Web display and phone pages',
      crumb: 'Screens and outputs / Web display and phone pages',
      lede: 'Show the program in any browser on your network, and use the remote control, messages and media upload pages from a phone.',
      sections: [
        {
          h: 'The local server',
          p: 'The local server runs the web display, the remote, the messages page and the upload page. Its home page links to each and lists this computer’s addresses.',
          list: [
            'Start server and Stop server are in Settings → Network → Local server. Start with AutoSermon keeps it running. Stop server switches the web display off too.',
            'Server status shows the address other devices use to reach this computer. Each page’s own address is on its card, with Copy beside it.',
            'Server port is 9876 unless you change it (1024–65535). After changing it while the server runs, press Restart server.'
          ],
          note: 'The other device must be on the same network. If it cannot connect, check that the computer’s firewall allows AutoSermon on that network.',
          code: 'http://192.168.1.24:9876/'
        },
        {
          h: 'Web display',
          p: 'Standard and above. A full-screen view of the program for a TV, a laptop or a streaming computer, opened by address instead of by cable. The Web display item in the menu under the Program preview also turns it on and off.',
          steps: [
            'In Settings → Outputs → Web display, turn on Web display. This starts the local server, now and each time AutoSermon opens.',
            'Copy the URL, or click Open to try it on this computer.',
            'Open the address on the other device and make the browser full screen.'
          ],
          note: 'Turning Web display off stops the local server, which also stops the remote, the upload page, the HTTP API and sync.',
          code: 'http://192.168.1.24:9876/display'
        },
        {
          h: 'What it shows',
          p: 'The web display follows the program: slides, verses, AI notes, the media layer, props and messages. It stays black while Audience is off, with a note in the corner saying why.',
          list: [
            'Screen sets whose layers and themes it follows: the theme slides take, and the themes verses and AI notes are set in, in the text boxes its look chooses. First active screen by default.',
            'Verse numbers and the translation follow Settings → Bible & AI → General. A reading stays in its first theme here: Then move to applies on the screens only.'
          ]
        },
        {
          h: 'In OBS or vMix',
          p: 'Add the display address as a browser source in OBS, or a web browser input in vMix, at 1920×1080. The page keeps a 16:9 frame at any size.'
        },
        {
          h: 'Remote control',
          p: 'A control page for a phone, showing what is on screen and the timer. It needs a PIN.',
          steps: [
            'In Settings → Network → Remote control, set a PIN of 4 to 8 digits. Until one is set, the remote stays locked.',
            'Press Start server if it is not running, and copy the Remote page address from the same card.',
            'On the phone, open the address and enter the PIN.'
          ],
          list: [
            'Previous and Next step through the slides of the presentation on screen.',
            'Clear output.',
            'Start, Pause and Reset for the timer the current session is on, or the first one in the Timer tab.'
          ],
          note: 'The phone asks for the PIN again after the PIN changes or the server restarts. After too many tries, the page asks you to wait a minute.',
          code: 'http://192.168.1.24:9876/remote'
        },
        {
          h: 'Messages from a phone',
          p: 'Nursery or welcome staff can put a message up from a phone. The page lists only messages with Phone page on, and uses the remote PIN.',
          steps: [
            'Set a PIN in Settings → Network → Remote control, if there is none.',
            'In the Messages tab, click the message to open it and turn on Phone page.',
            'Copy the Messages page address from Settings → Network → Remote control. On the phone, open it and enter the PIN.'
          ],
          list: [
            'Type a value for each fill-in, such as the child’s name, then tap Show. Timer and Clock fill themselves in.',
            'Update shows new values on a message that is already up; Hide takes it down.',
            'A message set to go after some seconds shows how long it has left.'
          ],
          note: 'A phone signed in to the remote can open the messages page too. Tries on either page count together.',
          code: 'http://192.168.1.24:9876/messages'
        },
        {
          h: 'Upload media from a phone',
          p: 'Uploaded photos, videos and audio go into the media library on this computer, up to 500 MB each.',
          steps: [
            'In Settings → Network → Remote media, turn on Upload page.',
            'Optionally, set a PIN of up to 8 digits.',
            'On the phone, open the Upload page address from the same card, enter the PIN and choose the files.'
          ],
          note: 'In the media window, Network (From another computer) shows the upload address. If the upload page is off, press Turn on there.',
          code: 'http://192.168.1.24:9876/media'
        },
        {
          h: 'Finding other computers',
          p: 'Scan, under Available computers in Settings → Network → Remote media, lists the AutoSermon computers on your network with their addresses. Copy copies an address and Open opens its home page.'
        }
      ]
    },
    {
      id: 'integrations',
      title: 'Integrations',
      crumb: 'Screens and outputs / Integrations',
      lede: 'Connect AutoSermon to ProPresenter, to other AutoSermon computers, and to your own scripts through the HTTP API.',
      sections: [
        {
          h: 'ProPresenter',
          p: 'Standard and above. AutoSermon writes what is on screen into four text files in a folder, and ProPresenter can show any of them in a text element.',
          steps: [
            'In Settings → Integrations → Services, turn on ProPresenter.',
            'Next to Output folder, click Browse and choose a folder the ProPresenter computer can read. Nothing is written until a folder is set. Open shows the folder.',
            'In ProPresenter, point a text element at each file you want to show.'
          ],
          list: [
            'autosermon-text.txt: the words on screen now.',
            'autosermon-reference.txt: the verse reference, the slide title or the AI note type.',
            'autosermon-translation.txt: the translation, for scripture only.',
            'autosermon-status.txt: live or clear.'
          ],
          note: 'The files are emptied whenever nothing is showing: after a clear, and while off air.'
        },
        {
          h: 'Sync between computers',
          p: 'AutoSermon computers on the same network can share what is on screen: the slide or verse, the media layer, props, messages, the stage message and the timers. Each computer still goes live on its own; libraries and settings are not shared.',
          steps: [
            'On every computer, press Start server in Settings → Network.',
            'On the computer that leads, set Sync mode to Master.',
            'On each computer that follows, set Sync mode to Slave, click Add peer and enter the leader’s address, such as http://192.168.1.24:9876.',
            'Check that the peer shows connected.'
          ],
          list: [
            'Peer is two-way: set both computers to Peer and add each one’s address to the other.',
            'Each peer shows its state, such as connected or not reachable. Remove takes it off the list.',
            'A computer in the Peers list can load this computer’s schedule with Schedules ▾ → From network…, whatever the sync mode.'
          ]
        },
        {
          h: 'HTTP API',
          p: 'Scripts and other programs on the network can drive AutoSermon over HTTP. The local server must be running.',
          steps: [
            'In Settings → Network → HTTP API, turn on Enable API.',
            'Click Generate to make a token, then copy it. Regenerate makes a new one, and the old token stops working.',
            'Send requests to the Base URL shown on the same card, with the header Authorization: Bearer followed by your token.'
          ],
          note: 'The API refuses requests from web pages served by other sites. Call it from a script or a program instead.',
          code: 'http://192.168.1.24:9876/api/v1'
        },
        {
          h: 'Endpoints',
          p: 'Paths are relative to the Base URL. POST bodies are JSON.',
          list: [
            'GET /status: whether the output is live or blacked out, what is on screen, the props and messages up, the timer and transcription.',
            'GET /library: playlists, items, media and props, with the ids the other calls take.',
            'POST /output/slide with {"itemId": "…", "slideIndex": 0} shows a slide and runs its actions. Slides are numbered from 0, in the song’s order.',
            'POST /output/scripture with {"ref": "John 3:16", "translation": "KJV"} shows a passage. The translation is optional.',
            'POST /output/message with {"text": "…"} shows a line of text.',
            'POST /output/next and /output/previous step the slide on screen in the song’s order, roll into the next or previous item of the playlist open in the app, or go verse by verse during a reading. At either end of the playlist, or the first or last verse of the book, they answer 409.',
            'POST /output/media with {"type": "image", "assetId": "…"} puts a background on the media layer. Use "video" for a video, or "solid", "gradient" or "none" with a value.',
            'POST /output/clear, /output/clear-slide and /output/clear-media clear every layer, the slide, or the background.',
            'POST /output/prop with {"id": "…", "on": true} puts a prop up or takes it down; with no on, it toggles. POST /output/clear-props takes every prop down.',
            'GET /messages: every message, with its id, name, text, the fill-ins it needs (fields) and whether it is up.',
            'POST /messages/show with {"id": "…", "values": {"Child": "Sam"}} shows a message. Give one value per fill-in; with no values, the ones typed last are used. A fill-in left empty is refused.',
            'POST /messages/hide with {"id": "…"} takes a message down. POST /output/clear-messages takes every message down and leaves the props.',
            'POST /output/blackout with {"on": true} makes every audience screen black and keeps what is up; {"on": false} brings it back. With no body, it toggles. The header shows Blacked out meanwhile; click it to bring the screens back.',
            'GET /macros: every macro, with its id, name, color, number of actions and collections.',
            'POST /macros/trigger with {"id": "…"} or {"name": "…"} runs a macro, as a click on it does.',
            'GET /timer returns the timer the current session is on, or the first one. POST /timer/start, /timer/pause and /timer/reset control it; start and reset take an optional {"seconds": 300}. POST /timer/session with {"sessionId": "…"} starts a session of the schedule.',
            'GET /timers: every timer, each with its id, name, mode, whether it is running, its seconds and the session running on it. POST /timers/start, /timers/pause and /timers/reset with {"id": "…"} or {"name": "…"} control one.',
            'GET /schedule: the schedule that is loaded.',
            'GET /bible/verses?ref=John%203:16 reads verses, and GET /bible/search?q=… searches the Bible. Both take an optional translation; search also takes a limit (25 by default, up to 100).',
            'GET /transcript?limit=100: the latest transcript lines, up to 500.'
          ],
          note: 'The API cannot turn the output on, so do that in the app. Each address can make up to 20 requests a second.'
        },
        {
          h: 'Example',
          p: 'Every answer is JSON with ok set to true or false; a failure also includes an error message.',
          code: [
            'curl -X POST http://192.168.1.24:9876/api/v1/output/scripture \\',
            '  -H "Authorization: Bearer YOUR_TOKEN" \\',
            '  -H "Content-Type: application/json" \\',
            '  -d \'{"ref": "John 3:16"}\''
          ].join('\n')
        },
        {
          h: 'Live updates',
          p: 'To follow changes as they happen, open a WebSocket to /ws on the same port and subscribe to program, timer, timers or transcript. The feed needs no token and is read-only. Each message names its channel in ch and carries the update in data. Send {"unsub": […]} to stop a channel.',
          code: 'ws://192.168.1.24:9876/ws\n{"sub": ["program", "timer", "transcript"]}'
        }
      ]
    }
  ]
}
