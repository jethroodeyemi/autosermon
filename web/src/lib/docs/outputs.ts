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
          p: 'Each connected monitor is an output in Settings → Outputs → Screens. The first is called Main screen; type in an output’s name field to rename it.',
          list: [
            'Enabled: whether this screen shows the program when you go live.',
            'Display: the monitor it fills. Movable window shows it in a window instead. Pick automatically takes a free monitor other than the one AutoSermon is on.',
            'Type: Audience shows the program to the congregation. Stage shows a stage layout to the people on the platform (see Stage screens).',
            'Timer on this screen: shows the countdown in the corner.',
            'Blackout this screen: blacks out this screen alone, until you end it or close AutoSermon.'
          ],
          note: 'With two or more monitors connected, the output on the screen AutoSermon runs on starts switched off each time the app opens. Switch it on if you want the program there too.'
        },
        {
          h: 'Placeholders',
          p: 'Add placeholder creates an output in a window with no monitor behind it. Move and resize it like any window, to rehearse on one screen or to give a capture program something to pick up.',
          list: [
            'Set up sample screens adds Stage, Back screen, Livestream and Audience as placeholders. Stage and Back screen are stage screens on the Current & next layout; Livestream wears the Lower third themes on a green background, for keying; Audience wears Clean, with the Upper half scripture and AI notes themes.',
            'Running Set up sample screens again updates those four rather than adding more.',
            'Only a placeholder can be removed. A monitor’s output can only be switched off.'
          ]
        },
        {
          h: 'Going live',
          p: 'You can send slides and verses while the output is off. The Program panel shows them, but the screens stay dark until you go live.',
          steps: [
            'Click Output off in the header, or press Ctrl+Enter (Cmd+Enter on a Mac). The button changes to Output on, and every enabled output opens full screen.',
            'Click Output on to turn every screen off.'
          ],
          note: 'To switch off one screen from the screen itself, move the mouse over it and press Esc, or click the ✕ that appears.'
        },
        {
          h: 'Clearing and blackout',
          p: 'The program has four layers, bottom to top: media, the slide or verse, props and messages. Clear all, above the Program preview, takes them all down; the icons beside it clear one layer each. Right-click the preview for the same choices.',
          list: [
            'Clear all (Shift+X): every layer.',
            'Clear slide (Shift+C): the slide or verse. The background stays.',
            'Clear media (Shift+M): the background. The slide stays.',
            'Clear props (Shift+P) and Clear messages (Shift+E).',
            'Blackout (Shift+B) hides everything on every screen, props and messages included, without clearing it. Press it again, or Blacked out in the header, to bring the screens back.',
            'Clear after, in Settings → Outputs → Screens, takes down what the app put up by itself (verses, AI notes, song lines) once it has sat unchanged for that many seconds: 120 by default, 0 to turn it off. What you put up yourself stays.'
          ]
        },
        {
          h: 'A different look on each screen',
          p: 'Each output lays out scripture and AI notes with its own themes. Slides appear as designed unless the live look gives the screen a Slide theme (see Looks).',
          list: [
            'To change a screen’s look, choose Edit “<screen>” scripture theme… on its right-click menu in Settings → Outputs → Screens.',
            'Default themes, above the screens, sets the scripture and AI notes themes for every screen without its own.',
            'To check every screen at once, choose All outputs in the menu under the Program preview, or pick one output to watch.'
          ]
        },
        {
          h: 'Looks',
          p: 'A look saves what every audience screen shows: its layers (Messages, Props, Slides and Media; Slides includes scripture and AI notes) and its Slide, Scripture and AI notes themes. Keep one for worship, one for the sermon and one for announcements, and switch every screen in one go. Looks are in Settings → Outputs → Looks.',
          list: [
            'New look saves the screens as they are now. Choose a look in the menu to edit it, then Use this look to put it on the screens.',
            'Changes to the live look apply at once. Changes to any other look wait until it is used.',
            'Switch looks from the look menu under the Program preview, from Output → Looks, or from a slide: right-click it and choose Add action → Look.',
            'Stage screens show their stage layout and are not part of a look.',
            'The web display follows the layers of the screen it mirrors.'
          ]
        },
        {
          h: 'Plugging and unplugging monitors',
          list: [
            'Unplugging a monitor closes its screen’s window. The output keeps its name, theme and settings and stays switched on, and the other screens carry on.',
            'While its monitor is unplugged, an output does not open anywhere else, and its Display reads Disconnected.',
            'Plug the same monitor back in, or another in its place, and the output takes it up again. If the output is on, its window reopens.',
            'An output with no scripture theme whose monitor is still unplugged the next time AutoSermon opens is removed.',
            'A monitor plugged in during a service arrives switched off; switch it on under Enabled. Plugged in before you go live, it arrives switched on.'
          ]
        }
      ]
    },
    {
      id: 'layouts',
      title: 'Scripture themes',
      crumb: 'Screens and outputs / Scripture themes',
      lede: 'Choose where verses and AI notes sit on each screen and how they look, and put a timer on the screens that need one.',
      sections: [
        {
          h: 'Open the editor',
          p: 'A scripture theme lays out verses on a screen, and an AI notes theme lays out notes. Slide themes are in Settings → Themes.',
          list: [
            'Scripture theme, beside the translation button on the Bible screen.',
            'Output → Scripture Theme… in the menu bar.',
            'Edit “<screen>” scripture theme…, on a screen’s right-click menu in Settings → Outputs → Screens, which opens on that screen’s theme.',
            'Theme editor → Open, under Default themes in Settings → Outputs → Screens.'
          ]
        },
        {
          h: 'Themes and screens',
          p: 'Switch between Scripture and AI notes at the top of the editor; the list on the left shows the themes of that kind. Each screen uses one of each, and one theme can be on several screens. Save theme keeps your changes; Cancel or Esc discards them.',
          list: [
            'Attached to: tick the screens that use this theme. The change applies at once.',
            'A screen with nothing ticked uses the Default themes, chosen in Settings → Outputs → Screens.',
            'Click + to duplicate the theme you are editing. New themes start as copies.',
            'Right-click a theme to attach it to a screen, duplicate, export or delete it. The last theme of each kind cannot be deleted.',
            'Built in, for scripture: Full screen, Lower third, Upper half, Left aligned and Minimal. For AI notes: Lower third, Full screen, Upper half and Quote. Screens start on Full screen for scripture and Lower third for AI notes.',
            'None has a background, so the media layer, or the screen’s own colour, shows behind the words.',
            'Reset returns the kind you are editing to its default look.'
          ]
        },
        {
          h: 'Regions',
          p: 'A scripture theme has two regions, Scripture text and Reference. An AI notes theme has one, AI note. Click a region on the stage, or pick it under Editing, to select it.',
          list: [
            'Drag a region to move it, or drag its handles to resize it. It snaps to the center lines.',
            'Arrow keys nudge the selected region by 1%, and Shift+arrow by 5%.',
            'Show on output hides or shows the selected region.',
            'Layout preset offers Lower third or Full screen / center. Moving a region makes the layout Custom.',
            'Right-click a region to center it, fill the width, reset its position or hide it. Right-click the stage for the presets and Reset to default.'
          ]
        },
        {
          h: 'Text, effects and background',
          list: [
            'Font and Size. Auto shrinks the text to fit its box. Custom sets a size in pixels on a 1920×1080 screen; text that does not fit still shrinks.',
            'Line height, alignment (left, center or right, and top, middle or bottom), text color, Bold and Italic.',
            'Options: Show translation name and Show verse number (Superscript or Inline) for scripture, and Show AI note type for notes.',
            'Fade when content changes fades each new verse or note in. Turn it off to cut instead. Verses the app shows by itself always cut.',
            'Effects: Stroke / outline, with a width and color, and Text shadow, with X, Y, Blur and a color.',
            'Text box: Box background puts a color behind the text, with its own Opacity.',
            'Background: None, Solid, Gradient, Image or Video. None lets the media layer show behind the verse. An image or video has a Fit (Contain, Cover or Fill) and a Dim, and a video keeps playing from one verse to the next.'
          ]
        },
        {
          h: 'A stage screen',
          p: 'A stage display is an output like any other, with its own theme and a timer.',
          steps: [
            'Plug in the stage monitor, find its output in Settings → Outputs → Screens, and name it Stage.',
            'Open the scripture theme editor. Under Scripture, click Stage scripture and tick Stage under Attached to.',
            'Switch to AI notes, click Stage notes and tick Stage again.',
            'Back in Settings → Outputs → Screens, switch on Timer on this screen for Stage.'
          ]
        },
        {
          h: 'Timer on a screen',
          p: 'The countdown from the Timer screen can sit in the bottom-right corner of any screen, with the current schedule item’s name above it. It turns red when the time runs over.',
          list: [
            'Show timer, in Settings → Outputs → Timer, turns the timer on or off for every screen at once.',
            'Timer on this screen, on each output in Settings → Outputs → Screens, then sets it for that screen alone.',
            'Font size, in Settings → Outputs → Timer, sets the countdown’s size on every screen and the web display, in pixels on a 1920×1080 screen.',
            'Hide from display, on the Timer screen, takes the countdown off every screen until you choose Show on display.'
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
          p: 'A prop is a design that sits above the slides: a lower third, an announcements bar, your church’s name in a corner. Props are in the Props tab, between the Program preview and Live transcription on the Presentation and Bible screens.',
          list: [
            'Click a prop to put it up, and again to take it down. Several can be up at once; the last one put up is on top.',
            'A red outline means it is on the screens. A dashed outline means it is up but the output is off or blacked out.',
            'Right-click a prop to show or hide, edit, duplicate, rename or delete it. + makes a new prop and opens the Props editor.',
            'Transition sets how long props and messages take to fade in and out: 0.6 seconds by default.',
            'New libraries start with Announcement ticker, Lower third, Corner tag, Countdown, Website and Title card.'
          ],
          note: 'Slide changes, automatic clearing and requests from the room never take a prop down. Clear all, Clear props (Shift+P) or a click does.'
        },
        {
          h: 'Designing a prop',
          p: 'The Props editor is the slide editor on one slide. The checkerboard shows where the slides and media show through.',
          list: [
            'Save writes the prop. If it is up, the screens show the change.',
            'Settings → Themes → Props lists every prop, with new, edit, duplicate, delete and the transition.'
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
            'Click a message to show it, and again to take it down. Several can be up at once, above the props.',
            'The pencil opens the message below the list: name, text, theme and Dismiss.',
            'Insert puts a fill-in in the text: Timer (time left on the timer), Clock (time of day), or Fill-in… for one you name, such as {Child}. Type its value before you click Show; the last value is kept.',
            'Dismiss: Manually stays up until you take it down; After takes it down after that many seconds.',
            'Update shows new values on a message that is already up.',
            'Message themes are in Settings → Themes → Messages. Tick Message text goes here on the text box that holds the words. New libraries start with Bottom ticker, Top banner, Corner notice and Alert.',
            'Phone page lists the message on the messages page for phones (see Web display and phone pages).'
          ],
          note: 'Nothing takes a manual message down except Clear all, Clear messages (Shift+E) or a click.'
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
            'Choose its Stage layout.'
          ],
          note: 'Blackout leaves stage screens showing. Blackout this screen, on the stage screen itself, still blacks it out.'
        },
        {
          h: 'Stage layouts',
          p: 'A stage layout arranges what a stage screen shows. New libraries start with Current & next, Pictures, Words only and Countdown.',
          list: [
            'To edit one, open the Stage tab beside Props and Messages and click Edit, or go to Settings → Themes → Stage.',
            'Add objects from the toolbar: the current slide’s text, picture or notes, the next slide’s text or picture, Clock, Timer, Stage message, Item, Group, Text and Output. With a verse up, next is the verse after it. An Output object shows another screen, live, as it shows.',
            'Drag an object to move it and its handles to resize it. Shift-click or Ctrl-click selects several. Drag a row in Objects to put it in front of or behind another.',
            'The inspector’s Shape tab sets the position, size, rotation, opacity, fill, border, shadow and corners, and Visibility: show an object only when, say, the stage message has text. The Text tab sets the font, size, colour, alignment, outline and shadow.',
            'The slide editor’s keys work here: Delete, Ctrl+C, X, V and D, Ctrl+Z and Ctrl+Y, Ctrl+A, the arrows to nudge, Ctrl+S to save.',
            'To switch a stage screen’s layout during a service, click the arrows beside it in the Stage tab.'
          ]
        },
        {
          h: 'Stage message',
          steps: [
            'Open the Stage tab beside Props and Messages.',
            'Type the message and click Show. Click Show again to change it while it is up.',
            'Click Hide to take it down.'
          ],
          note: 'The message shows only on stage screens whose layout has a Stage message object. Its box flashes a few times when the message goes up or changes; turn this off, or change the colour, with Flash when shown in the stage layout editor.'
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
            'Start server and Stop server are in Settings → Network → Local server. Start with AutoSermon keeps it running.',
            'Local IP address, on the same card, is the address other devices use to reach this computer.',
            'Server port is 9876 unless you change it (1024–65535). After changing it, press Restart server.'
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
          p: 'The web display follows the program: slides as designed, verses, AI notes, the media layer, props and messages. It stays black while the output is off or blacked out, with a note in the corner saying why.',
          list: [
            'Mirrors picks the screen whose theme options it follows: verse numbers, translation name, note type, and whether verses and notes fade. First active screen by default.',
            'Verses and notes use the web display’s own layout; only the options above follow the theme.',
            'The timer appears along the bottom when Show timer is on in Settings → Outputs → Timer, at the Font size set there.'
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
            'Copy the Remote page address from the same card. On the Timer screen, Remote access link also starts the server and copies it.',
            'On the phone, open the address and enter the PIN.'
          ],
          list: [
            'Previous and Next step through the slides of the presentation on screen.',
            'Clear output and Blackout.',
            'Start, Pause and Reset for the timer.'
          ],
          note: 'The phone asks for the PIN again after the PIN changes or the server restarts. After five wrong tries, wait a minute.',
          code: 'http://192.168.1.24:9876/remote'
        },
        {
          h: 'Messages from a phone',
          p: 'Nursery or welcome staff can put a message up from a phone. The page lists only messages with Phone page on, and uses the remote PIN.',
          steps: [
            'Set a PIN in Settings → Network → Remote control, if there is none.',
            'In the Messages tab, open a message with the pencil and turn on Phone page.',
            'Copy the Messages page address from Settings → Network → Remote control. On the phone, open it and enter the PIN.'
          ],
          list: [
            'Type a value for each fill-in, such as the child’s name, then tap Show. Timer and Clock fill themselves in.',
            'Update shows new values on a message that is already up; Hide takes it down.',
            'A message set to go after some seconds shows how long it has left.'
          ],
          note: 'A phone signed in to the remote can open the messages page too. Wrong PINs on either page count together.',
          code: 'http://192.168.1.24:9876/messages'
        },
        {
          h: 'Upload media from a phone',
          p: 'Uploaded files go into the media library on this computer, up to 500 MB each.',
          steps: [
            'In Settings → Network → Remote media, turn on Upload page.',
            'Optionally, set a PIN of up to 8 digits.',
            'On the phone, open the upload address, enter the PIN and choose photos or videos.'
          ],
          note: 'The Network tab of the media window shows the upload address. If the upload page is off, press Turn on there.',
          code: 'http://192.168.1.24:9876/media'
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
            'Next to Output folder, click Browse and choose a folder the ProPresenter computer can read.',
            'In ProPresenter, point a text element at each file you want to show.'
          ],
          list: [
            'autosermon-text.txt: the words on screen now.',
            'autosermon-reference.txt: the verse reference, the slide title or the AI note type.',
            'autosermon-translation.txt: the translation, for scripture only.',
            'autosermon-status.txt: live or clear.'
          ],
          note: 'The files are emptied whenever nothing is showing: after a clear, while off air and during a blackout.'
        },
        {
          h: 'Sync between computers',
          p: 'AutoSermon computers on the same network can share what is on screen: the slide or verse, the media layer, blackout and the timer. Each computer still goes live on its own; libraries and settings are not shared.',
          steps: [
            'On every computer, press Start server in Settings → Network.',
            'On the computer that leads, set Sync mode to Master.',
            'On each computer that follows, set Sync mode to Slave, click Add peer and enter the leader’s address, such as http://192.168.1.24:9876.',
            'Check that the peer shows connected.'
          ],
          list: [
            'Peer is two-way: set both computers to Peer and add each one’s address to the other.',
            'A computer in the Peers list can load this computer’s schedule with Load schedule → From network, whatever the sync mode.',
            'Scan, under Available computers in Settings → Network, finds other AutoSermon computers on the network and their addresses.'
          ]
        },
        {
          h: 'HTTP API',
          p: 'Scripts and other programs on the network can drive AutoSermon over HTTP. The local server must be running.',
          steps: [
            'In Settings → Network → HTTP API, turn on Enable API.',
            'Click Generate to make a token, then copy it. Regenerating it stops the old token from working.',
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
            'GET /library: playlists, items and media, with the ids the other calls take.',
            'POST /output/slide with {"itemId": "…", "slideIndex": 0} shows a slide. Slides are numbered from 0.',
            'POST /output/scripture with {"ref": "John 3:16", "translation": "KJV"} shows a passage. The translation is optional.',
            'POST /output/message with {"text": "…"} shows a line of text.',
            'POST /output/next and /output/previous step through the presentation on screen.',
            'POST /output/media with {"type": "image", "assetId": "…"} puts a background on the media layer. Use "video" for a video.',
            'POST /output/clear, /output/clear-slide and /output/clear-media clear every layer, the slide, or the background.',
            'POST /output/prop with {"id": "…", "on": true} puts a prop up or takes it down; with no on, it toggles. POST /output/clear-props takes every prop down.',
            'GET /messages: every message, with its id, name, text, the fill-ins it needs (fields) and whether it is up.',
            'POST /messages/show with {"id": "…", "values": {"Child": "Sam"}} shows a message. Give one value per fill-in; with no values, the ones typed last are used. A fill-in left empty is refused.',
            'POST /messages/hide with {"id": "…"} takes a message down. POST /output/clear-messages takes every message down and leaves the props.',
            'POST /output/blackout with {"on": true} or {"on": false}. With no body, it toggles blackout.',
            'GET /timer returns the timer. POST /timer/start, /timer/pause and /timer/reset control it; start and reset take an optional {"seconds": 300}. POST /timer/session with {"sessionId": "…"} starts a schedule item.',
            'GET /schedule: the schedule loaded on the Timer screen.',
            'GET /bible/verses?ref=John%203:16 reads verses, and GET /bible/search?q=… searches the Bible. Both take an optional translation.',
            'GET /transcript?limit=100: the latest transcript lines.'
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
          p: 'To follow changes as they happen, open a WebSocket to /ws on the same port and subscribe to program, timer or transcript. The feed needs no token and is read-only. Each message names its channel in ch and carries the update in data.',
          code: 'ws://192.168.1.24:9876/ws\n{"sub": ["program", "timer", "transcript"]}'
        }
      ]
    }
  ]
}
