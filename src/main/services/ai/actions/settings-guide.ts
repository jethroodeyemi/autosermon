/**
 * Every setting the Settings screen shows, by its real key: what it means,
 * what it takes, and where it lives. `set_setting` checks a change against
 * this and against the setting's current type; `read` scope "settings"
 * shows the values beside these words.
 *
 * Some keys are not set here on purpose. Secrets (PINs, tokens, API keys) are
 * typed by the operator into Settings and never pass through the assistant.
 * Others have an action of their own that checks what they name — a
 * microphone the window can see, a translation that is installed — and
 * `set_setting` points there instead.
 */
import { REFLOW_SIZES } from '@shared/defaults'

export interface SettingGuide {
  /** Settings page id, for opening it. */
  page: string
  desc: string
  /** Allowed string values. */
  values?: readonly string[]
  min?: number
  max?: number
  /** A list whose entries must be among these. */
  items?: readonly string[]
}

const g = (page: string, desc: string, extra: Omit<SettingGuide, 'page' | 'desc'> = {}): SettingGuide => ({ page, desc, ...extra })

export const SETTINGS_GUIDE: Record<string, SettingGuide> = {
  /* Transcription */
  'transcription.mode': g('transcription', 'How speech is recognised: on this computer, in the cloud, or by another AutoSermon.', { values: ['local', 'cloud', 'remote'] }),
  'transcription.cloudProvider': g('transcription', 'Which cloud service transcribes in cloud mode.', { values: ['autosermon', 'openai', 'groq', 'gemini'] }),
  'transcription.remoteUrl': g('transcription', 'Address of the other AutoSermon for remote mode.'),
  'transcription.language': g('transcription', 'Recognition language code (en, es, fr, pt, yo…).'),
  'transcription.noiseReduction': g('transcription', 'Noise reduction on the microphone (can cut held notes; off for choirs).'),
  'transcription.sampleRate': g('transcription', 'Microphone capture rate in Hz.', { values: ['16000', '44100', '48000'] }),
  'transcription.keepHistory': g('transcription', 'Keep past transcripts.'),
  'transcription.historyDays': g('transcription', 'Days transcripts are kept.', { min: 1, max: 3650 }),
  'transcription.silenceTimeout': g('transcription', 'Seconds of silence before a line is closed.', { min: 1, max: 120 }),
  'transcription.beamSize': g('transcription', 'Local decoding beam (1 is fastest).', { min: 1, max: 8 }),

  /* Bible & AI */
  'bible.searchMode': g('bible', 'Scripture search online (also by meaning, uses the AI provider) or offline (words and references only); the command palette, the LAN API and the assistant follow it.', { values: ['online', 'offline'] }),
  'bible.updateHistory': g('bible', 'Keep past searches in the Chat tab.'),
  'bible.threshold': g('bible', 'How close a search match must be, 0–100.', { min: 0, max: 100 }),
  'bible.paraphrase.enabled': g('bible', 'Detect verses that are paraphrased, not only read by reference.'),
  'bible.paraphrase.mode': g('bible', 'Paraphrase detection online (AI ranking) or offline.', { values: ['online', 'offline'] }),
  'bible.paraphrase.model': g('bible', 'AI ranking model: the fastest for the provider, or the provider’s default model.', { values: ['fast', 'default'] }),
  'bible.paraphrase.strict': g('bible', 'Strict paraphrase matching.'),
  'bible.paraphrase.threshold': g('bible', 'How sure a paraphrase must be to show, 0–100.', { min: 0, max: 100 }),
  'bible.paraphrase.minChunkWords': g('bible', 'Shortest stretch of words checked.', { min: 0, max: 100 }),
  'bible.paraphrase.maxChunkWords': g('bible', 'Longest stretch of words checked (0: no limit).', { min: 0, max: 200 }),
  'bible.paraphrase.priorChunks': g('bible', 'Context lines checked with each.', { min: 0, max: 20 }),
  'bible.aiNotes.enabled': g('bible', 'Write AI notes (points, quotes, applications) from the sermon.'),
  'bible.aiNotes.guidance': g('bible', 'Guidance for how AI notes are written.'),
  'bible.general.followNamedVersion': g('bible', 'Switch to a version the preacher names, if installed.'),
  'bible.general.followReading': g('bible', 'Show a passage one verse at a time and follow the reader through it (with Auto live on).'),
  'bible.general.followNewDetections': g('bible', 'Jump the Detected panel to each new verse.'),
  'bible.general.addDetectedToHistory': g('bible', 'Add detected verses to the search history.'),
  'bible.general.addDetectedToChatOnGoLive': g('bible', 'Add a detected verse to the search history when it is sent live.'),
  'bible.general.followLiveInBibleTab': g('bible', 'The Bible tab follows what is live.'),
  'bible.general.openBibleOnGoLive': g('bible', 'Open the Bible tab when a verse goes live.'),
  'bible.general.goLiveOnEnter': g('bible', 'Enter in search sends the verse live.'),
  'bible.general.hoverPreview': g('bible', 'Preview a verse on hover.'),
  'bible.general.directColor': g('bible', 'Colour of verses read by reference.'),
  'bible.general.paraphraseColor': g('bible', 'Colour of paraphrased verses.'),
  'bible.general.autoLiveThreshold': g('bible', 'How sure a paraphrase must be before Auto live sends it, 0–100.', { min: 0, max: 100 }),
  'bible.general.autoLiveKinds': g('bible', 'What Auto live may put on the screens by itself (remove "verse" to stop verses going up by themselves, "song" for songs).', { items: ['song', 'verse', 'point', 'application', 'quote', 'summary'] }),
  'bible.general.verseNumbers': g('bible', 'Verse numbers before each verse on the screens, whatever theme it is set in: small and raised, in line, or none.', { values: ['superscript', 'inline', 'hidden'] }),
  'bible.general.showTranslation': g('bible', 'Show the translation after the reference on the screens ("John 3:16 (KJV)"); a licensed one always shows it.'),
  'bible.general.followOutsideSession': g('bible', 'Follow songs outside the session: while the app runs the service, a session with no playlist of its own sings from the service’s playlist (and one that does not sing, from the next session’s too). Off (the default), a session follows only the playlist and presentation it names, so one naming neither puts no song up; verses and notes are unaffected. Name a playlist on a session with update_session instead, to follow songs there only.'),

  /* AI providers */
  'ai.defaultProvider': g('ai', 'The AI provider used ("" picks the first connected).', { values: ['', 'cloud', 'openai', 'anthropic', 'gemini', 'groq', 'ollama'] }),
  'ai.defaultModel': g('ai', 'The model used with the default provider ("" for its default).'),
  'ai.assistantEnabled': g('ai', 'The assistant is on.'),
  'ai.providers.openai.defaultModel': g('ai', 'OpenAI model.'),
  'ai.providers.anthropic.defaultModel': g('ai', 'Anthropic model.'),
  'ai.providers.gemini.defaultModel': g('ai', 'Gemini model.'),
  'ai.providers.groq.defaultModel': g('ai', 'Groq model.'),
  'ai.providers.ollama.defaultModel': g('ai', 'Ollama model.'),

  /* Outputs */
  'display.web.enabled': g('display', 'The web display: the program in any browser on the network.'),
  'display.web.outputId': g('display', 'The screen whose look the web display copies (null: the first that is on).'),
  'display.timer.show': g('display', 'Show the timer on the audience screens.'),
  'display.timer.fontSize': g('display', 'Timer size in pixels on a 1920×1080 screen.', { min: 24, max: 600 }),
  'display.mediaSound.muted': g('display', 'Videos from the media library go up with their sound off (the media controls set it).'),
  'display.mediaSound.volume': g('display', 'Volume videos from the media library go up with, 0–1.', { min: 0, max: 1 }),
  'display.stageMessage.auto.show': g('display', 'Show a stage message by itself near the end of the running timer, an auto service included.'),
  'display.stageMessage.auto.text': g('display', 'The stage message shown near the end of the timer.'),
  'display.stageMessage.auto.seconds': g('display', 'Seconds before the timer ends that the stage message shows.', { min: 5, max: 3600 }),
  'display.stageMessage.auto.hide': g('display', 'Take that stage message down when the timer is reset or the next session starts.'),
  'display.autoClearSeconds': g('display', 'Seconds before something the app put up by itself clears (0: never).', { min: 0, max: 3600 }),
  'display.outputOnLaunch': g('display', 'Turn the output on when AutoSermon opens, when a switched-on screen is on another monitor or is a placeholder.'),
  'display.videoPlayback': g('display', 'Largest video the screens play: auto (1080p copies of larger videos), 720 (720p copies, for a slower computer) or original (every file as it is). Huge pictures also show from a lighter copy, except with original.', { values: ['auto', '720', 'original'] }),

  /* Songs */
  'songs.hotkeysEnabled': g('songs', 'Section hotkeys (V, C, B…) jump to song sections.'),
  'songs.onlyWhenLyricDeck': g('songs', 'Section hotkeys only while a song is open.'),
  'songs.groups': g('songs', 'Song sections: [{name, color, key, enabled}].'),

  /* Props */
  'props.fadeMs': g('themes', 'How long props and messages fade in and out, ms.', { min: 0, max: 5000 }),

  /* Requests from the room */
  'voice.requests.mode': g('bible', 'Requests from the room ("media, give us John 3"): off, suggest (writes what it would do) or act.', { values: ['off', 'suggest', 'act'] }),
  'voice.requests.scripture': g('bible', 'Requests may show and move scripture.'),
  'voice.requests.deck': g('bible', 'Requests may move inside the live deck.'),
  'voice.requests.translation': g('bible', 'Requests may change the translation.'),
  'voice.requests.holdTimer': g('bible', 'Requests may keep a verse up longer.'),
  'voice.requests.takeDown': g('bible', 'Requests may clear the screens.'),
  'voice.requests.followReader': g('bible', 'Follow a reader who says a bare "verse 7".'),
  'voice.requests.song': g('bible', 'A song asked for is offered to the operator, or ignored.', { values: ['off', 'suggest'] }),
  'voice.requests.deskWords': g('bible', 'What the church calls the desk: ["media", "technical"].'),
  'voice.requests.holdRenewals': g('bible', 'How many times one verse may be kept up longer.', { min: 0, max: 20 }),

  /* Recovery */
  'recovery.retentionDays': g('recovery', 'Days deleted items stay in Recovery.', { min: 1, max: 3650 }),

  /* Integrations */
  'integrations.proPresenter': g('integrations', 'Send AutoSermon’s text to ProPresenter.'),
  'integrations.proPresenterFolder': g('integrations', 'Folder ProPresenter watches for that text.'),

  /* Recorder */
  'recorder.outputFolder': g('recorder', 'Recordings folder ("" for the default).'),
  'recorder.naming': g('recorder', 'File names: session name and time, or time only.', { values: ['session-timestamp', 'timestamp'] }),
  'recorder.videoBitrate': g('recorder', 'Video bitrate in bits per second (6000000 is 6 Mbps).', { min: 500_000, max: 50_000_000 }),
  'recorder.audioOnlyEnabled': g('recorder', 'Keep the audio-only recorder ready.'),

  /* Network */
  'network.port': g('network', 'Local server port.', { min: 1024, max: 65535 }),
  'network.autoStart': g('network', 'Start the local server with AutoSermon.'),
  'network.remoteMedia.enabled': g('network', 'The phone media upload page.'),
  'network.syncMode': g('network', 'Keep other AutoSermons in step: off, master, slave or peer.', { values: ['off', 'master', 'slave', 'peer'] }),
  'network.syncPeers': g('network', 'Addresses of the other AutoSermons.'),
  'network.api.enabled': g('network', 'The LAN API.'),

  /* Features */
  'features.slides': g('features', 'The Presentation tab.'),
  'features.timer': g('features', 'The Timer tab.'),
  'features.bible': g('features', 'The Bible tab.'),
  'features.recorder': g('features', 'The Recorder tab.'),
  'features.stream': g('features', 'The Stream tab.'),

  /* Stream */
  'stream.switcher': g('stream', 'Who makes the picture: app (this computer, from its cameras) or atem.', { values: ['app', 'atem'] }),
  'stream.sender': g('stream', 'Who sends the stream: app (this computer) or atem (its own streaming, Mini Pro and up).', { values: ['app', 'atem'] }),
  'stream.service': g('stream', 'Where it goes: youtube, or custom (serverUrl).', { values: ['youtube', 'custom'] }),
  'stream.serverUrl': g('stream', 'The RTMP or RTMPS server of a custom service.'),
  'stream.resolution': g('stream', 'Picture size when this computer sends.', { values: ['720p', '1080p'] }),
  'stream.fps': g('stream', 'Frames a second when this computer sends: 30 or 60.', { min: 30, max: 60 }),
  'stream.videoKbps': g('stream', 'Video bitrate in kbit/s when this computer sends.', { min: 500, max: 20000 }),
  'stream.audioDevice': g('stream', 'The sound input sent with the stream, by its system name (read scope "devices"); "" for none. For the second of two with that name, also set stream.audioDeviceIndex to 1.'),
  'stream.overlayOutputId': g('stream', 'The screen (an output id) whose lyrics, scripture and props go over the cameras; null for none.'),
  'stream.transition.style': g('stream', 'This computer’s transition: cut or mix.', { values: ['cut', 'mix'] }),
  'stream.transition.durationMs': g('stream', 'How long a mix takes, ms.', { min: 100, max: 5000 }),
  'stream.atem.address': g('stream', 'The ATEM’s IP address.'),
  'stream.atem.multiviewDevice': g('stream', 'The capture device showing the ATEM’s multiview, by system name. For the second of two with that name, also set stream.atem.multiviewDeviceIndex to 1.'),
  'stream.atem.programDevice': g('stream', 'The capture device carrying the ATEM’s program, for sending it from this computer; on the graphics screen a camera from it is drawn as a hole the key shows the ATEM’s own picture through, never the screen inside itself. For the second of two with that name, also set stream.atem.programDeviceIndex to 1.'),
  'stream.atem.graphicsOutputId': g('stream', 'The screen (an output id) plugged into the ATEM for its graphics, keyed there on its background colour; null for none.'),
  'stream.atem.graphicsInput': g('stream', 'The ATEM input that screen comes in on (an input number); null until chosen.'),
  'stream.atem.cutToGraphics': g('stream', 'While a look fills the graphics screen edge to edge (a verse full screen, a title, a verse beside a camera box), cut the ATEM’s program to its input and back as it goes. Only while the ATEM keys that input on air.'),
  'stream.auto.vision': g('stream', 'How automatic switching sees: offline (on this computer) or online (an AI model).', { values: ['offline', 'online'] }),
  'stream.auto.lead': g('stream', 'The lead camera, by source key (read scope "stream"); null for none.'),
  'stream.auto.media': g('stream', 'The media feed (the slides), by source key; null for none.'),
  'stream.auto.minShotSeconds': g('stream', 'Seconds a shot stays up at least.', { min: 1, max: 120 }),
  'stream.auto.manualHoldSeconds': g('stream', 'Seconds automatic switching waits after a cut by hand.', { min: 0, max: 600 }),
  'stream.auto.transition': g('stream', 'In Auto: a cut, or the transition (auto).', { values: ['cut', 'auto'] }),

  /* MIDI */
  'midi.deviceId': g('midi', 'MIDI output for the test note.'),
  'midi.channel': g('midi', 'Test note channel.', { min: 1, max: 16 }),
  'midi.note': g('midi', 'Test note number.', { min: 0, max: 127 }),
  'midi.velocity': g('midi', 'Test note velocity.', { min: 0, max: 127 }),
  'midi.inputId': g('midi', 'MIDI input listened to ("" for every input).'),

  /* Account, version, look */
  'account.checkIn': g('account', 'The daily anonymous check-in.'),
  'account.errorReports': g('account', 'Error reports: the app’s errors, scrubbed of names and paths, sent to the developers. Off unless the operator turns them on.'),
  'ui.theme': g('account', 'The app’s colours: dark or light.', { values: ['dark', 'light'] }),
  'ui.thumbWidth': g('account', 'Slide thumbnail width in pixels (the cards widen to fill each row).', { min: 120, max: 1200 }),
  'ui.view': g('account', 'Slides as a grid or a list.', { values: ['grid', 'list'] }),
  'ui.reflowTextSize': g('account', 'The reflow editor’s Text size: its words’ size in pixels.', { min: REFLOW_SIZES.textSize.min, max: REFLOW_SIZES.textSize.max }),
  'ui.reflowThumbWidth': g('account', 'The reflow editor’s Size: its thumbnails’ width in pixels.', { min: REFLOW_SIZES.thumbWidth.min, max: REFLOW_SIZES.thumbWidth.max })
}

/**
 * Settings that name a device by its system name, each with the sibling that
 * says which of the devices with that name it is: 0 (stored as absent) for the
 * first, 1 for the second of two identical ones. The sibling is not in the
 * defaults, so it has no guide line of its own.
 */
export const DEVICE_INDEXES: Record<string, string> = {
  'stream.audioDevice': 'stream.audioDeviceIndex',
  'stream.atem.multiviewDevice': 'stream.atem.multiviewDeviceIndex',
  'stream.atem.programDevice': 'stream.atem.programDeviceIndex'
}

/** Keys set by an action of their own, which checks what they name. */
export const SETTINGS_BY_ACTION: Record<string, string> = {
  'transcription.microphoneId': 'set_microphone',
  'transcription.localModel': 'set_speech_model',
  'transcription.localBinary': 'choose_speech_engine',
  'bible.defaultTranslation': 'set_translation',
  'bible.starred': 'star_translation',
  'display.displayId': 'set_output_display',
  'display.scriptureLayoutId': 'set_scripture_theme',
  'display.notesLayoutId': 'set_notes_theme',
  'display.outputs': 'update_output / add_output / remove_output',
  'recorder.cameraId': 'set_camera',
  'recorder.videoAudioId': 'set_recording_microphone',
  'recorder.audioId': 'set_recording_microphone',
  'stream.cameras': 'add_stream_camera / update_stream_camera / remove_stream_camera',
  'stream.auto.rules': 'add_switch_rule / update_switch_rule / move_switch_rule / remove_switch_rule',
  'stream.auto.mode': 'set_auto_switching',
  inputs: 'add_input / update_input / remove_input',
  'midi.bindings': 'add_midi_binding / remove_midi_binding',
  hotkeys: 'set_hotkey',
  'ui.defaultThemeId': 'set_default_theme',
  'account.deviceName': 'rename_device'
}

/** Secrets: typed into Settings by the operator, never through the assistant. */
export const SECRET_SETTINGS: Array<{ pattern: RegExp; page: string; what: string }> = [
  { pattern: /^network\.remote\.pin$/, page: 'network', what: 'the phone remote PIN' },
  { pattern: /^network\.remoteMedia\.pin$/, page: 'network', what: 'the media upload PIN' },
  { pattern: /^network\.api\.token$/, page: 'network', what: 'the LAN API token' },
  { pattern: /^stream\.(hasKey|key|streamKey)$/, page: 'stream', what: 'the stream key' },
  { pattern: /^ai\.providers\.[a-z]+\.(key|apiKey|hasKey|secret|token)$/i, page: 'ai', what: 'an AI provider key' },
  { pattern: /^ai\.providers\.[a-z]+\.baseUrl$/, page: 'ai', what: 'where an AI provider key is sent' },
  { pattern: /(^|\.)(pin|password|token|secret|apiKey|api_key)$/i, page: 'account', what: 'a secret' }
]

/** Never set by anyone but the app. */
export const INTERNAL_SETTINGS: RegExp[] = [/^version$/, /^panels\b/, /^account\.deviceId$/, /^transcription\.modelSpeed\b/, /^bible\.lastChapter$/, /^ui\.(onboardingDone|tourDone|programWatching)$/, /^ui\.lastOpen\b/, /^display\.stageMessage\.text$/]

/** Strips what must never reach the model from a settings object (a copy). */
export const redactSettings = (settings: unknown): unknown => {
  const copy = JSON.parse(JSON.stringify(settings ?? {})) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  if (copy.network?.remote) copy.network.remote.pin = copy.network.remote.pin ? '(set)' : ''
  if (copy.network?.remoteMedia) copy.network.remoteMedia.pin = copy.network.remoteMedia.pin ? '(set)' : ''
  if (copy.network?.api) copy.network.api.token = copy.network.api.token ? '(set)' : ''
  delete copy.panels
  if (copy.transcription) delete copy.transcription.modelSpeed
  return copy
}
