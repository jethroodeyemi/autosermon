import type { DocGroup } from '../content'

export const STREAM: DocGroup = {
  name: 'Streaming',
  items: [
    /* ---------------------------------------------------------- going live */
    {
      id: 'stream',
      title: 'Streaming to YouTube',
      crumb: 'Streaming / Streaming to YouTube',
      lede: 'Stream the service to YouTube from this computer: its own cameras, switched on the Stream screen, with the lyrics and scripture over them.',
      sections: [
        {
          h: 'Set it up',
          steps: [
            'In YouTube Studio, choose Go live → Stream and copy the stream key.',
            'In Settings → Stream → Stream, paste it into Stream key and press Save.',
            'Under Quality, choose the Resolution and Frame rate. Video bitrate changes to YouTube’s suggestion for them; lower it if the connection is slow.',
            'Under Sound, choose the Input that carries the sound desk’s mix.',
            'On the Switcher tab, set Switch with to This computer. Press Add camera for each camera, then name it, such as Pulpit or Choir, and check its device.',
            'Under Overlay, choose the Screen whose lyrics, scripture and props go over the cameras, such as the Livestream screen from Set up sample screens in Settings → Outputs.'
          ],
          note: 'For another server, set Service to Custom server and enter its RTMP or RTMPS address under Server. Remove, beside Stream key, deletes the saved key.'
        },
        {
          h: 'The Stream screen',
          p: 'Open Stream in the header. Preview and Program sit side by side, with every source below: each camera, and Slides, the program as the audience screen shows it.',
          list: [
            'Click a source to put it on Preview. Double-click it, or double-click Preview, to cut it to air.',
            'The Program and Preview rows below work like a switcher’s buttons.',
            'CUT takes Preview to air at once. AUTO takes it with the transition: CUT or MIX, beside them, with the length of a mix in the list.',
            'Overlay ON AIR puts the overlay screen’s layers over the cameras, or takes them off.',
            'A camera that is unplugged or not answering is named above the sources.',
            'Settings… opens Settings → Stream.'
          ]
        },
        {
          h: 'Going live',
          steps: [
            'Press Go live. Once the stream is up, the time on air, the bitrate and the frame rate show beside the button.',
            'To end it, press End stream and confirm.'
          ]
        }
      ]
    },

    /* ---------------------------------------------------------------- ATEM */
    {
      id: 'stream-atem',
      title: 'ATEM switchers',
      crumb: 'Streaming / ATEM switchers',
      lede: 'Drive a Blackmagic ATEM switcher from the Stream screen, with its multiview and its panel, and stream from the ATEM or from this computer.',
      sections: [
        {
          h: 'Connect',
          steps: [
            'Connect the ATEM to the same network as this computer. Its IP address is in ATEM Setup.',
            'In Settings → Stream → Switcher, set Switch with to ATEM, enter the Address and press Connect. Switcher then shows the model and firmware.',
            'Under Multiview, choose the capture device carrying the ATEM’s multiview.'
          ],
          note: 'Any ATEM on firmware 7.2 or later. The panel shows the keys, downstream keys, macros, recording and audio the switcher has. With no multiview picture, its inputs show as tiles. Connect and Disconnect are also at the top of the Stream screen.'
        },
        {
          h: 'The panel',
          list: [
            'Click a window of the multiview to put that input on Preview; double-click it to cut it to air.',
            'The Program and Preview rows, CUT, AUTO and the fader bar work as on the switcher.',
            'MIX, DIP, WIPE, DVE and STING choose the transition. Rate sets its length in frames.',
            'Next transition: BKGD and KEY 1, KEY 2… choose what the next transition takes. ON AIR 1, ON AIR 2… put a key on or off air at once.',
            'Downstream keys: TIE, ON AIR and AUTO for each DSK.',
            'FTB fades to black, and back.',
            'On the right: Recording on the switcher (Record and Stop recording), Macros (click one to run it), and Audio (On, AFV or Off for each input, and its level).'
          ]
        },
        {
          h: 'Streaming with an ATEM',
          p: 'Under Settings → Stream → Switcher → Sending, choose who sends the stream with Sent by. The stream key and service are set on the Stream tab either way.',
          list: [
            'The ATEM: Go live sets the switcher’s streaming to your service and key, and starts it. Not offered for a switcher that cannot stream.',
            'This computer: under Program, choose the capture device that carries the ATEM’s program. Quality and Sound on the Stream tab apply only to this choice.'
          ]
        },
        {
          h: 'Graphics from AutoSermon',
          p: 'An audience screen plugged into an ATEM input can carry AutoSermon’s graphics for the stream, keyed on the screen’s background color: lower thirds and verses over the camera, and full-screen looks the ATEM cuts to. Its looks are made in the theme editor, with Animations for how they build in and out.',
          steps: [
            'In Settings → Outputs → Screens, give that screen a background color to key on, such as green.',
            'On the ATEM, key that input over the program, with a chroma key or a downstream key, and put the key on air.',
            'In Settings → Stream → Switcher → Graphics, choose the Screen and the ATEM Input it comes in on.',
            'Turn on Cut to it for full-screen looks.'
          ],
          list: [
            'While a look fills the whole frame, such as a verse full screen, the program cuts to the graphics input, and back as the look goes. It cuts only while a key of that input is on air, and a cut you make yourself is left as it is.',
            'Program, under Graphics or Sending, is the capture device carrying the ATEM’s program. A video input of that device is never drawn on the graphics screen: its box is left in the key color, so the ATEM’s own camera shows there and the program never feeds back into itself.'
          ]
        }
      ]
    },

    /* ------------------------------------------------------- auto switching */
    {
      id: 'auto-switching',
      title: 'Automatic switching',
      crumb: 'Streaming / Automatic switching',
      lede: 'Let AutoSermon choose the shot: keep the lead camera up, cut to where something happens, and cover the stage when the preacher leaves it.',
      sections: [
        {
          h: 'Modes',
          p: 'Choose the mode under Automatic switching, on the right of the Stream screen, or in Settings → Stream → Automatic switching.',
          list: [
            'Assist puts its choice on Preview, with the reason. Press Take to put it on air. This is the default.',
            'Auto takes its choice to air, with the transition or a cut (In Auto, in Settings).',
            'Off leaves the switching to you.',
            'Below the mode, the Stream screen shows the people and movement on each source, and the latest choices. (offered) marks one that Assist offered and nobody took.'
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
          p: 'Settings → Stream → Automatic switching sets the Lead camera, the Media feed (the source showing your slides) and the rules. Rules… on the Stream screen opens it. Higher rules take priority; when no rule wants a source, the lead camera is on.',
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
