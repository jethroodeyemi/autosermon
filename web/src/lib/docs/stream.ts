import type { DocGroup } from '../content'

export const STREAM: DocGroup = {
  name: 'Live',
  items: [
    /* ------------------------------------------------------- the Live page */
    {
      id: 'live',
      title: 'The Live page',
      crumb: 'Live / The Live page',
      lede: 'Switch between cameras, slides and videos, then record and stream the result. The page works like an ATEM switcher, on this computer or on an ATEM.',
      sections: [
        {
          h: 'Set it up',
          steps: [
            'Open Live in the header. The first time, the connected cameras and the default microphone are added.',
            'To add another camera, press an empty input on the panel and choose it.',
            'In Settings → Inputs, name the cameras and microphones, and set each camera’s framing.',
            'In Settings → Live → Switcher, choose the Resolution and Frame rate of the recording and the stream.'
          ],
          note: 'To work an ATEM instead of this computer’s own switcher, see ATEM switchers.'
        },
        {
          h: 'Preview and Program',
          p: 'Program is what is recorded and streamed. Preview is what goes on next. Below them is every source: the cameras, Slides (the audience screen), two media players and the super source.',
          list: [
            'Click a source to put it on Preview. Double-click it to cut it to Program.',
            'PGM and PVW, the two rows at the bottom of the panel, do the same.',
            'CUT takes Preview to Program at once. AUTO takes it with the transition. The fader bar beside FTB moves the transition by hand.',
            'FTB fades Program to black, and back.',
            'On the keyboard, 1 to 9 put an input on Preview, and with Ctrl (⌘ on a Mac) cut to it. Space is CUT and Enter is AUTO.'
          ]
        },
        {
          h: 'Transitions',
          p: 'Choose one under Effect and its length under Duration. The Transitions palette, on the right, has the rest.',
          list: [
            'Mix, Dip, Wipe, DVE and Sting. A wipe has 18 patterns, softness and a border. A sting plays a clip from a media player.',
            'Next transition chooses what changes with it: Background, Key 1 or Key 2.',
            'Preview plays the transition on Preview only.'
          ]
        },
        {
          h: 'Keys and picture in picture',
          p: 'A key lays one source over another. Key 1 and Key 2 can go with a transition. DSK 1 and DSK 2 stay on top of everything.',
          list: [
            'To put lyrics and verses over the cameras, choose an audience screen as the Fill source of DSK 1, such as a Livestream placeholder, and press ON.',
            'Luma cuts by brightness, Chroma by a color such as a green screen, and Pattern by a shape. DVE makes a box with a position, a size, a crop and a border.',
            'Picture in picture puts Key 1 on as a box, in a corner or on half of the picture.',
            'Select bus fills a key from the panel: press what to fill in the lower row, then the source above it.'
          ]
        },
        {
          h: 'Super source, media players and colors',
          list: [
            'Super source puts up to four sources in one picture. Choose a layout, then the source of each box.',
            'A media player holds a picture or video from the media library, with Play, Restart and Loop.',
            'Color 1 and Color 2 are plain colors. Color bars and Black are sources too.'
          ]
        },
        {
          h: 'Macros',
          p: 'The Macro keys run your macros, from the Macros tab on the Presentation and Bible pages. To do several things on the switcher at one press, make a macro and add its Switcher actions: for example, Slides on Preview, a wipe, Auto, then DSK 1 on (see Macros).'
        },
        {
          h: 'Cameras',
          p: 'The Camera palette and the CAM keys set a camera’s gain, black level, contrast and saturation, and what the camera itself allows, such as zoom, focus and shutter. Reset puts them back.'
        },
        {
          h: 'Sound',
          p: 'The Audio palette mixes the sound of the recording and the stream.',
          list: [
            'On is always heard. AFV is heard while its camera is on Program. Off is silent.',
            'Level and Delay are set for each input. Master is the whole mix.',
            'Slides is the sound of videos on the slides. It starts at Off.',
            'Headphones play the mix on this computer.'
          ]
        },
        {
          h: 'Video out',
          p: 'A monitor, a projector or a placeholder can show Program, Preview, the multiview, Clean feed (Program without its keys) or any source.',
          steps: [
            'In Settings → Outputs → Screens, set the screen’s Type to Live and choose its Source.',
            'Change the source from the Live page, under Video out or in the Outputs palette.'
          ],
          note: 'Live screens turn on and off with Audience in the header.'
        }
      ]
    },

    /* ---------------------------------------------------------- going live */
    {
      id: 'stream',
      title: 'Streaming to YouTube',
      crumb: 'Live / Streaming to YouTube',
      lede: 'Stream what is on Program to YouTube, or to any RTMP server.',
      sections: [
        {
          h: 'Set it up',
          steps: [
            'In YouTube Studio, choose Go live → Stream and copy the stream key.',
            'In Settings → Live → Streaming, paste it into Stream key and press Save.',
            'Lower Video bitrate if the connection is slow. It follows YouTube’s suggestion for the resolution and frame rate.'
          ],
          note: 'For another server, set Service to Custom server and enter its RTMP or RTMPS address under Server. Remove, beside Stream key, deletes the saved key.'
        },
        {
          h: 'Go live',
          steps: [
            'On the Live page, press ON AIR under Stream. The time on air and the bitrate show at the top.',
            'To end the stream, press OFF and confirm.'
          ],
          note: 'If the connection drops, the stream reconnects by itself.'
        }
      ]
    },

    /* ----------------------------------------------------------- recording */
    {
      id: 'recorder',
      title: 'Recording the service',
      crumb: 'Live / Recording the service',
      lede: 'Record what is on Program, with its sound, to a video file on this computer.',
      sections: [
        {
          h: 'Make a recording',
          steps: [
            'On the Live page, press REC under Record. The clock at the top runs.',
            'To pause, press Pause in the Recording palette. Resume carries on in the same file.',
            'Press STOP. A message gives the saved file’s path.'
          ],
          note: 'Shift+R starts and stops the recording from any page. Change the key in Settings → Hotkeys.'
        },
        {
          h: 'Where files go',
          p: 'In Settings → Live → Recording, choose the Output folder. Videos go into its video folder and audio files into its audio folder. Open folder shows them.',
          list: ['Turn on Separate audio file to save the sound on its own as well.']
        },
        {
          h: 'File names',
          p: 'Each file is named after the session that was running when it started, then the date and time. With no session, it uses the transcript’s title, or else Service.',
          code: 'Sermon-2026-09-27_10-30-00.mp4'
        },
        {
          h: 'Format and quality',
          p: 'Recordings are MP4, or WebM where this computer cannot make MP4.',
          list: [
            'Video bitrate runs from 2 Mbps (small files) to 20 Mbps (archival). 6 Mbps is recommended.',
            'An hour takes about 2.7 GB at 6 Mbps, and about 9 GB at 20 Mbps.'
          ]
        },
        {
          h: 'Disk space',
          p: 'The time left on the disk shows beside REC at the top of the Live page. Under 2 GB free, a warning appears: the recording may stop early.'
        }
      ]
    },

    /* ---------------------------------------------------------------- ATEM */
    {
      id: 'stream-atem',
      title: 'ATEM switchers',
      crumb: 'Live / ATEM switchers',
      lede: 'Work a Blackmagic ATEM switcher from the Live page, and record and stream on the ATEM or on this computer.',
      sections: [
        {
          h: 'Connect',
          steps: [
            'Connect the ATEM to the same network as this computer. Its IP address is in ATEM Setup.',
            'In Settings → Live → Switcher, set Switcher to ATEM, enter the Address and press Connect. Status then shows the model and firmware.',
            'Under Multiview, choose the capture device carrying the ATEM’s multiview.'
          ],
          note: 'Any ATEM on firmware 7.2 or later. With no multiview picture, its inputs show as tiles.'
        },
        {
          h: 'The page with an ATEM',
          p: 'The panel and the palettes are the ones this computer’s switcher has, with the keys, macros, outputs and cameras of your ATEM.',
          list: [
            'Click a window of the multiview to put it on Preview. Double-click it to cut to it.',
            'Macros runs the ATEM’s macros. Record macro… records a new one.',
            'Video out sets what each of the ATEM’s outputs carries.',
            'The Camera palette works Blackmagic cameras through the ATEM.'
          ]
        },
        {
          h: 'Recording and streaming',
          list: [
            'Settings → Live → Recording → Record on chooses the ATEM’s own disk or this computer.',
            'Settings → Live → Streaming → Stream from chooses the ATEM or this computer. The ATEM gets your service and stream key when you go live.',
            'For this computer to do either, choose the capture device carrying the ATEM’s program under Settings → Live → Switcher → Program, and its sound under Program audio.'
          ],
          note: 'ATEM is not offered where the switcher cannot record or stream.'
        },
        {
          h: 'Graphics from AutoSermon',
          p: 'An audience screen plugged into an ATEM input can carry AutoSermon’s graphics, keyed on the screen’s background color: lower thirds and verses over the camera, and full-screen looks the ATEM cuts to.',
          steps: [
            'In Settings → Outputs → Screens, give that screen a background color to key on, such as green.',
            'On the ATEM, key that input over the program, with a chroma key or a downstream key, and put the key on air.',
            'In Settings → Live → Switcher → Graphics, choose the Screen and the ATEM Input it comes in on.',
            'Turn on Cut to it for full-screen looks.'
          ],
          list: [
            'While a look fills the whole frame, such as a verse full screen, the program cuts to the graphics input, and back as the look goes. It cuts only while a key of that input is on air, and a cut you make yourself is left as it is.',
            'A video input of the Program device is never drawn on the graphics screen: its box is left in the key color, so the ATEM’s own camera shows there.'
          ]
        }
      ]
    },

    /* ------------------------------------------------------- auto switching */
    {
      id: 'auto-switching',
      title: 'Automatic switching',
      crumb: 'Live / Automatic switching',
      lede: 'Let AutoSermon choose the shot: keep the lead camera up, cut to where something happens, and cover the stage when the preacher leaves it.',
      sections: [
        {
          h: 'Modes',
          p: 'Choose the mode under Automatic switching on the Live page.',
          list: [
            'Off leaves the switching to you.',
            'Assist puts its choice on Preview, with the reason. Press Take to put it on Program.',
            'Auto takes its choice to Program, with the transition or a cut (In Auto, in Settings → Live → Automatic switching).',
            'Below the mode are the people and movement on each source, and the latest choices. (offered) marks one that Assist offered and nobody took.'
          ],
          note: 'After you cut by hand, it waits 15 seconds before choosing again (Pause after a manual cut). A shot stays up for at least 4 seconds (Shortest shot).'
        },
        {
          h: 'Vision',
          list: [
            'Offline counts the people in each source and measures movement on this computer.',
            'Online has an AI model look at every source every few seconds and report the people and how much is happening. It needs an AI provider in Settings → AI providers with a model that reads pictures.'
          ],
          note: 'With an ATEM, automatic switching sees through the multiview, so choose its capture device under Multiview.'
        },
        {
          h: 'Rules',
          p: 'Settings → Live → Automatic switching has the Lead camera, the Media feed (the source showing your slides) and the rules. Rules… on the Live page opens it. Higher rules take priority. When no rule wants a source, the lead camera is on.',
          list: [
            'Cover an empty camera: nobody on the lead camera for 6 seconds, cut to the media feed; back after someone has been there 3 seconds.',
            'Follow movement: some movement on any other camera for 2 seconds, cut to it for up to 12 seconds. Choose a little, some or a lot.',
            'Cut on screen changes: when a verse goes up, a song starts, a slide goes up, media starts or the screens clear, cut to a source for a number of seconds. The verse rule starts switched off.'
          ],
          note: 'Choose the Lead camera and the Media feed first: a rule that names one that is not set does nothing. Add rule adds a rule; switch one off with its switch, change the order with the arrows, and Remove deletes it. A source that is no longer there shows (missing).'
        }
      ]
    }
  ]
}
