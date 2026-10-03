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
            'In Settings → Stream → Stream, paste it into Stream key and press Save. AutoSermon keeps it encrypted on this computer and never shows it again.',
            'Choose the Resolution and Frame rate. Video bitrate follows YouTube’s suggestion; change it if your connection is slow.',
            'Under Sound, choose the input carrying the sound desk’s mix.',
            'In Settings → Stream → Switcher, set Switch with to This computer, then press Add camera for each camera plugged in and give each a name, such as Pulpit or Choir.',
            'Under Overlay, choose the screen whose lyrics, scripture and props go over the cameras. The Livestream screen from Set up four screens is made for it.'
          ],
          note: 'For a server other than YouTube, set Service to Custom server and enter its RTMP or RTMPS address.'
        },
        {
          h: 'The Stream screen',
          p: 'The Stream tab shows Preview and Program side by side, with every source below: each camera, and Slides, which is the program as the main screen shows it.',
          list: [
            'Click a source to put it on Preview; double-click it to cut it straight to air.',
            'The Program and Preview rows below work like a switcher’s buttons.',
            'CUT takes Preview to air at once; AUTO mixes to it. Choose CUT or MIX, and how long a mix takes, beside them.',
            'Overlay ON AIR shows or hides the overlay screen’s layers over the cameras.'
          ]
        },
        {
          h: 'Going live',
          steps: [
            'Press Go live. The first time, AutoSermon downloads its encoder (about 30 MB); Settings → Stream → Encoder → Download now does it ahead of time.',
            'Once live, the time on air, the bitrate and the frame rate show beside the button.',
            'Press End stream, and confirm, to end it.'
          ],
          note: 'If the connection drops, AutoSermon reconnects by itself and shows Reconnecting… until it is back.'
        }
      ]
    },

    /* ---------------------------------------------------------------- ATEM */
    {
      id: 'stream-atem',
      title: 'ATEM switchers',
      crumb: 'Streaming / ATEM switchers',
      lede: 'Drive a Blackmagic ATEM switcher from the Stream screen, with its multiview and its whole panel, and let it send the stream.',
      sections: [
        {
          h: 'Connect',
          steps: [
            'Put the ATEM on the same network as this computer. Its IP address is in ATEM Setup.',
            'In Settings → Stream → Switcher, set Switch with to ATEM, enter the Address and press Connect.',
            'For the multiview, connect the ATEM’s USB-C port (Mini Pro, Extreme and SDI models) or a capture card on its multiview output, and choose it under Multiview.'
          ],
          note: 'Every ATEM on firmware 7.2 or later works. The panel builds itself from what the switcher reports: its inputs, keys, downstream keys, macros, streaming, recording and audio mixer. A plain ATEM Mini has no multiview output; its inputs show as tiles instead.'
        },
        {
          h: 'The panel',
          list: [
            'The multiview is the switcher’s own: click a window to put that input on Preview, double-click it to cut it to air.',
            'Program and Preview rows, CUT, AUTO and the fader bar work as on the switcher.',
            'MIX, DIP, WIPE, DVE and STING choose the transition; Rate sets its length in frames.',
            'Next transition: BKGD and KEY 1–4 choose what the next transition takes. ON AIR puts a key on or off air at once.',
            'Downstream keys: TIE, ON AIR and AUTO for each.',
            'FTB fades to black and back.',
            'Recording on the switcher, Macros and Audio are on the right.'
          ]
        },
        {
          h: 'Streaming with an ATEM',
          p: 'Under Settings → Stream → Switcher → Sending, choose who sends the stream.',
          list: [
            'The ATEM: Go live sets the switcher’s streaming service and key and starts it. For the Mini Pro, Extreme and SDI models with streaming.',
            'This computer: choose the capture device carrying the ATEM’s program under Program. For an ATEM without streaming, or to stream at a higher quality.'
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
          list: [
            'Assist puts its choice on Preview, with the reason, for you to Take. This is where it starts.',
            'Auto takes its choice to air itself, with the transition or a cut (In Auto, in Settings → Stream → Automatic switching).',
            'Off leaves the switching to you.'
          ],
          note: 'After you cut by hand, it waits before choosing again (After a cut by hand, wait). A shot also stays up for at least the Shortest shot.'
        },
        {
          h: 'Seeing',
          list: [
            'Offline counts the people in each camera and measures movement on this computer. The person detector is downloaded the first time (4.6 MB).',
            'Online sends a still of every camera to your AI provider every few seconds, and it says how many people each has and how much is happening. It needs an AI provider with a model that reads pictures.'
          ],
          note: 'With an ATEM, AutoSermon sees through its multiview, so set the multiview’s capture device.'
        },
        {
          h: 'Rules',
          p: 'Settings → Stream → Automatic switching sets the Lead camera, the Media feed (the slides, or the ATEM input this computer feeds) and the rules. The first rule that wants a source wins; with none, the lead camera is on.',
          list: [
            'Cover an empty camera: nobody on the lead camera for 6 seconds, cut to the media feed; back once someone has been there 3 seconds.',
            'Follow movement: movement with people in it on another camera for 2 seconds, cut to it for up to 12 seconds.',
            'Cut on what the app does: when a verse goes up, a song starts, a slide goes up, media starts or the screens clear, cut to a source for a time.'
          ],
          note: 'Switch a rule off with its switch, and use the arrows to change the order.'
        }
      ]
    }
  ]
}
