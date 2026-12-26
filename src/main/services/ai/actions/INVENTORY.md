# Assistant inventory

Everything a person can do through AutoSermon’s screens, and how the assistant reaches it. Built from the catalog in this folder; `tests/unit/assistant-catalog.test.ts` checks that every IPC key and every store action the screens call appears here, covered or excluded with a reason.

Risk: `read` looks only; `change` changes the library or settings; `live` changes what the screens show (needs `explicit`, else the operator is asked); `destructive` deletes or overwrites (always asked); `external` leaves the app. "asks" marks the few others that are put to the operator (signing out, restarting).

## Actions (281)

### library — Library: items, folders, playlists, recovery, text import templates

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `create_item` | change | main | Make a presentation (a song’s words, sermon slides, notices…) with slides, optionally adding it to a playlist. | `library:saveItem`, `library:savePlaylist` |
| `update_item` | change | main | Rename an item, move it to another folder, or change its credits, tags, arrangement or the size of its slides. | `library:saveItem` |
| `duplicate_item` | change | main | Copy an item ("… copy"), optionally into a playlist after the original. | `library:duplicateItem`, `library:savePlaylist` |
| `delete_item` | destructive | main | Delete an item (it goes to Recovery and leaves every playlist). | `library:deleteItem` |
| `restore_deleted` | change | main | Bring an item, playlist or schedule back from Recovery. | `library:restoreItem` |
| `purge_deleted` | destructive | main | Remove one Recovery entry for good, or empty Recovery. | `library:purgeDeleted` |
| `create_folder` | change | main | Make a library folder, optionally inside another. | `library:saveFolder` |
| `update_folder` | change | main | Rename a folder or move it under another. | `library:saveFolder` |
| `duplicate_folder` | change | main | Copy a library folder ("… copy") with copies of the folders and items in it. | `library:duplicateFolder`, store.duplicateFolder |
| `delete_folder` | destructive | main | Delete a folder with everything in it: its items and folders go to Recovery as one entry, where they can be restored. | `library:deleteFolder` |
| `create_playlist_folder` | change | main | Make a playlist folder, to group playlists (a year of Sundays, the youth services). | `library:savePlaylistFolder`, store.savePlaylistFolder |
| `rename_playlist_folder` | change | main | Rename a playlist folder. | `library:savePlaylistFolder` |
| `duplicate_playlist_folder` | change | main | Copy a playlist folder ("… copy") with copies of the folders and playlists in it; the items in them are not copied. | `library:duplicatePlaylistFolder`, store.duplicatePlaylistFolder |
| `delete_playlist_folder` | destructive | main | Delete a playlist folder with the folders in it; its playlists go to Recovery, each restorable. | `library:deletePlaylistFolder`, store.deletePlaylistFolder |
| `move_playlist` | change | main | Move a playlist or playlist folder: into a folder or to the top of the list, and before another one there, as dragging it does. | `library:arrangePlaylists`, store.arrangePlaylists |
| `create_playlist` | change | main | Make a playlist (a service running order), optionally filled with items in order. | `library:savePlaylist` |
| `update_playlist` | change | main | Rename a playlist or change its date or notes. | `library:savePlaylist` |
| `add_to_playlist` | change | main | Add items to a playlist, at the end or at a position. | `library:savePlaylist` |
| `remove_from_playlist` | change | main | Take items or headings out of a playlist (they stay in the library). | `library:savePlaylist` |
| `reorder_playlist` | change | main | Put a playlist in a new order (every entry, headings included). | `library:savePlaylist` |
| `add_playlist_heading` | change | main | Put a section heading into a playlist ("Worship", "Sermon"). | `library:savePlaylist` |
| `rename_playlist_heading` | change | main | Rename a heading in a playlist. | `library:savePlaylist` |
| `delete_playlist` | destructive | main | Delete a playlist (to Recovery); its items stay in the library. | `library:deletePlaylist` |
| `create_template` | change | main | Make a text import template (how Import text splits words into slides). | `library:saveTemplate` |
| `update_template` | change | main | Change a text import template. | `library:saveTemplate` |
| `delete_template` | destructive | main | Delete a text import template. | `library:deleteTemplate` |
| `proofread` | read | main | Correct spelling, grammar and punctuation in some text, keeping the voice and any quoted scripture. | `ai:proofread` |
| `recap_slides` | change | main | Make a sermon recap item from a transcript’s points and verses (the live one unless one is named). | `ai:recapSlides`, `library:saveItem` |
| `search_library` | read | main | Search items, playlists and more by words, as the command palette does: one result per item; one found by its words carries the line (match) and its slide (slideIndex). | `library:search` |

### slides — Slides and layers: text, styles, backgrounds, media, timers, slide actions

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `add_slides` | change | main | Add slides to an item, at the end or at a position. New slides take the item’s theme. | `library:saveItem` |
| `add_media_slides` | change | main | Add one slide per picture or video, each filling the screen as an image or video layer (background: true puts it in the slide’s background). | `library:saveItem` |
| `update_slide` | change | main | Change a slide’s words, title, group, notes, background or transition. | `library:saveItem`, `props:save`, `messages:saveTheme` |
| `delete_slides` | destructive | main | Remove slides from an item. | `library:saveItem` |
| `disable_slides` | change | main | Disable slides, or enable them again. Next, Previous and automatic following pass over a disabled slide; a click still puts it up. | `library:saveItem` |
| `set_go_to_next` | change | main | Set the Go to next timer: a presentation whose slides go on by themselves (a slideshow), or stay up until someone moves on. | `library:saveItem` |
| `move_slide` | change | main | Move a slide to another position in its item. | `library:saveItem` |
| `duplicate_slide` | change | main | Copy a slide, placing the copy right after it, or where `at` says ("end"). | `library:saveItem` |
| `add_layer` | change | main | Add a layer (text, image, video, shape, timer, icon, HTML) to a slide, a theme, a prop or a message theme. | `library:saveItem`, `props:save`, `messages:saveTheme`, `library:saveTheme` |
| `update_layer` | change | main | Change a layer: its words, style, place and size, picture, fit, scrolling, fill, timer format… | `library:saveItem`, `props:save`, `messages:saveTheme`, `library:saveTheme` |
| `remove_layer` | change | main | Remove a layer. | `library:saveItem`, `props:save`, `messages:saveTheme`, `library:saveTheme` |
| `arrange_layer` | change | main | Bring a layer to the front, send it to the back, or move it one step. | `library:saveItem`, `props:save`, `messages:saveTheme`, `library:saveTheme` |
| `set_slide_actions` | change | main | Set what else happens when a slide goes live: clear a layer, show media, a prop or a message, drive the timer, switch stage screens, run a macro. | `library:saveItem` |
| `add_slide_action` | change | main | Add one action to a slide’s list (see set_slide_actions for the kinds). | `library:saveItem` |
| `remove_slide_action` | change | main | Remove one action from a slide. | `library:saveItem` |

### themes — Themes and the categories they are filed in

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `create_theme` | change | main | Make a theme: background, text style, where the words sit, named text boxes (a title, a reference…), and layers stamped on every slide. | `library:saveTheme` |
| `update_theme` | change | main | Change a theme’s name, category, size, background, text style, text position, named text boxes or visibility in menus. | `library:saveTheme` |
| `duplicate_theme` | change | main | Copy a theme to make one of your own from it, in the same category unless told. | `library:saveTheme` |
| `delete_theme` | destructive | main | Delete a theme, a built-in one too (it stays deleted). Items wearing it keep their slides; screens that set verses or AI notes in it take the default. | `library:deleteTheme` |
| `apply_theme` | change | main | Put a theme on an item: every slide takes its background, text style, text position and layers. | `library:saveItem`, store.applyTheme |
| `set_default_theme` | change | main | Choose the theme new items start in (null: none). | `settings:patch` |
| `create_theme_category` | change | main | Make a category to file themes in: every theme menu lists the categories, then the themes in each. | `library:saveThemeCategory` |
| `rename_theme_category` | change | main | Rename a theme category, System and My themes too. | `library:saveThemeCategory` |
| `delete_theme_category` | destructive | main | Delete a theme category. Its themes are kept and go back to System (the ones that ship) or My themes. | `library:deleteThemeCategory` |

### layouts — The themes verses and AI notes are set in on each screen, and the boxes that take them

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `set_scripture_theme` | change | main | Choose the theme verses are set in on a screen (or a saved look’s screen, or the default), and which of its text boxes take the verse and the reference. | `settings:patch`, `program:updateOutput`, `program:saveLook` |
| `set_notes_theme` | change | main | Choose the theme AI notes are set in on a screen (or a saved look’s screen, or the default), and which of its text boxes take the note and its label. | `settings:patch`, `program:updateOutput`, `program:saveLook` |

### stage — Stage layouts, stage message

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `create_stage_layout` | change | main | Make a stage layout: what a stage screen shows (current and next slide or words, notes, clock, timer, stage message, text, another screen). | `library:saveStageLayout` |
| `update_stage_layout` | change | main | Rename a stage layout, or change its size or its background colour. | `library:saveStageLayout` |
| `add_stage_object` | change | main | Add an object to a stage layout. | `library:saveStageLayout` |
| `update_stage_object` | change | main | Change a stage object: place, size, style, words, clock or timer format, visibility conditions… | `library:saveStageLayout` |
| `remove_stage_object` | change | main | Remove an object from a stage layout. | `library:saveStageLayout` |
| `duplicate_stage_layout` | change | main | Copy a stage layout ("… copy"). | `library:duplicateStageLayout` |
| `delete_stage_layout` | destructive | main | Delete a stage layout, a shipped one too (one always stays); its screens take the first layout. | `library:deleteStageLayout` |
| `set_stage_layout` | live | main | Switch a stage screen (or every stage screen) to a stage layout. | `program:stageLayout` |
| `show_stage_message` | live | main | Show words to the people on the platform, on every stage screen’s message box. | `program:stageMessage` |
| `clear_stage_message` | live | main | Take the stage message down. | `program:stageMessage` |

### props — Props

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `create_prop` | change | main | Make a prop: a logo in a corner, a lower third, a ticker, a countdown — layers on a see-through slide. | `props:save` |
| `update_prop` | change | main | Rename a prop, or change its size or background. Its layers change with add_layer / update_layer / remove_layer (propId). | `props:save` |
| `duplicate_prop` | change | main | Copy a prop. | `props:save` |
| `delete_prop` | destructive | main | Delete a prop (taken off the screens first). | `props:delete` |
| `show_prop` | live | main | Put a prop up on the screens (it stays until hidden or cleared). | `program:showProp` |
| `hide_prop` | live | main | Take a prop off the screens. | `program:hideProp` |
| `toggle_prop` | live | main | Show a prop, or hide it if it is up. | `program:toggleProp` |

### messages — Messages and message themes

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `create_message` | change | main | Make a message: words put over everything, in a message theme, with fill-ins typed each time ({Child}) and live {Timer} / {Timer: a timer’s name} / {Clock}. | `messages:save` |
| `update_message` | change | main | Change a message’s name, words, theme, dismissal or phone-page listing. | `messages:save` |
| `delete_message` | destructive | main | Delete a message (taken off the screens first). | `messages:delete` |
| `show_message` | live | main | Put a message up, with a value for each of its fill-ins. | `program:showMessage` |
| `hide_message` | live | main | Take a message down. | `program:hideMessage` |
| `toggle_message` | live | main | Show a message, or take it down if it is up. | `program:toggleMessage` |
| `create_message_theme` | change | main | Make a message theme: the look a message’s words go into (a ticker, a banner, a corner notice). | `messages:saveTheme` |
| `update_message_theme` | change | main | Rename a message theme, change its size, its background, or which text box takes the words. Layers change with the layer actions (messageThemeId). | `messages:saveTheme` |
| `delete_message_theme` | destructive | main | Delete a message theme; its messages show in the first theme left. | `messages:deleteTheme` |

### macros — Macros: actions run together at one click, and their collections

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `create_macro` | change | main | Make a macro: actions run together at one click on its tile (clear, a look, a prop, media, the timer, the switcher, recording…). | `macros:save` |
| `update_macro` | change | main | Rename a macro, change its colour, icon or startup, replace its actions or add to them. | `macros:save` |
| `duplicate_macro` | change | main | Copy a macro, into the collections it is in. | `macros:save`, `macros:saveCollections` |
| `delete_macro` | destructive | main | Delete a macro, out of every collection. Slides and macros that run it skip it. | `macros:delete` |
| `run_macro` | live | main | Run a macro now, as a click on its tile does. | `program:triggerMacro` |
| `macro_collection` | change | main | Make, rename or delete a macro collection. Deleting one keeps its macros in the others. | `macros:saveCollections` |
| `place_macro` | change | main | Add a macro to a collection, move it to one, take it out of one, or put it at a place in one. | `macros:saveCollections` |

### output — What the screens show, and the screens themselves

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `show_slide` | live | main | Send a slide of an item to the screens (its slide actions run with it). | `program:show`, store.goLiveSlide |
| `next_slide` | live | renderer | Go to the next slide on the screens (into the next item of the open playlist at the end). | store.nextSlide |
| `previous_slide` | live | renderer | Go back a slide on the screens. | store.prevSlide |
| `show_scripture` | live | main | Put a Bible passage on the screens, in an installed translation. | `bible:parseRef`, `bible:verses`, `program:show` |
| `show_media` | live | main | Put a picture or video on the media layer, under whatever slide is up. | `program:showMedia` |
| `media_controls` | live | main | Play, pause, restart, seek or skip the video on the media layer, or set its loop, sound and volume, on every screen. | `program:mediaTransport` |
| `show_ai_note` | live | renderer | Put an AI note from the notes panel on the screens. | store.goLive |
| `show_detection` | live | renderer | Put a verse the transcript raised (Detected panel) on the screens. | store.goLive |
| `clear` | live | main | Clear the screens: everything, or one layer (slide, media, props, messages, video input, audio). | `program:clear`, `program:clearSlide`, `program:clearMedia`, `program:clearProps`, `program:clearMessages`, `program:clearVideoInput`, `program:clearAudio`, store.clearLive, store.clearSlide, store.clearMedia, store.clearProps, store.clearMessages, store.clearVideoInput, store.clearAudio |
| `set_output_live` | live | main | Turn the audience screens on (open them) or off — the header’s Audience button. The stage screens are set_stage_live. | `program:setLive`, store.setAudience |
| `set_stage_live` | live | main | Turn the stage screens (the ones facing the platform) on or off — the header’s Stage button, apart from the audience screens. | `program:setStageLive`, store.setStage |
| `retranslate_live` | live | main | Show the verse on the screens in another installed translation. | `program:retranslate` |
| `identify_screens` | live | main | Show each monitor its number, colour and screen name for a few seconds, to tell which connection is which (Identify in Settings → Outputs). | `program:identifyScreens` |
| `setup_screens` | live | main | Set up the standard four screens in one go: Stage, Confidence monitor, Livestream (green, lower third) and Audience. | `program:setupScreens` |
| `add_output` | change | main | Add a placeholder screen, a window with no monitor behind it; or, with displayId, a screen on a free part of a monitor. A monitor’s own screen comes with the monitor: to use a monitor, change that one (update_output). | `program:addOutput` |
| `update_output` | change | main | Change a screen: name, on/off, role, theme, the themes its verses and AI notes are set in, stage layout, what a live screen shows, colour, layers, monitor, the part of the monitor it fills, a placeholder’s size. | `program:updateOutput` |
| `use_look` | live | main | Switch every audience screen to a saved look: its layers and themes. | `program:applyLook` |
| `new_look` | change | main | Save the audience screens as they are now as a new look. | `program:newLook` |
| `update_look` | change | main | Rename a saved look, or change one screen in it: layers, theme, the themes verses and AI notes are set in. The live look changes the screens at once. | `program:saveLook` |
| `remove_look` | destructive | main | Remove a saved look (the screens need one; the live one gives way to the first left). | `program:removeLook` |
| `remove_output` | destructive | main | Remove a placeholder screen (a connected monitor can only be switched off). | `program:removeOutput` |
| `set_output_display` | live | main | Choose the monitor the main output uses (null: pick automatically). | `program:setDisplay`, store.setDisplay |
| `show_video_input` | live | main | Put a video input (a camera or capture card, live) on the video input layer, beneath the media, on every screen. | `program:showVideoInput` |
| `play_audio` | live | main | Play an audio file from the media library on the audio layer (the Audio tab), from the start, out of this computer. | `program:playAudio` |
| `audio_controls` | live | main | Play, pause, skip to the next or previous track, seek, set the volume or Repeat of the audio layer. | `program:audioTransport` |

### timer — Timers, schedules (orders of service) and their sessions, running a service

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `set_timer` | live | main | Set a timer to a length (minutes, seconds) or a time to count down to, and start it. | `timers:save`, `timers:reset`, `timers:start` |
| `start_timer` | live | main | Start a timer, or go on with a paused one. | `timer:start`, `timers:start` |
| `pause_timer` | live | main | Pause a timer. | `timer:pause`, `timers:pause` |
| `reset_timer` | live | main | Reset a timer to its own length or time, stopped. | `timer:reset`, `timers:reset` |
| `create_timer` | change | main | Make a timer: a named countdown, countdown to a time of day, or elapsed timer, for slides, props, messages and stage layouts to show and schedules to run on. | `timers:save`, `timers:start` |
| `update_timer` | change | main | Rename a timer, or change its type, length, time, overrun or what it does by itself. | `timers:save` |
| `delete_timer` | destructive | main | Delete a timer. What shows it shows nothing in its place, and a session set to it has no timer. | `timers:delete` |
| `timer_next` | live | main | Go on to the next session of the schedule (its trigger slide goes up). A running service goes on with it. | `timer:next` |
| `set_timer_options` | change | main | The schedule’s switches: auto play into the next session, use durations, trigger once, dynamic adjustment. | `timer:set` |
| `reset_triggers` | change | main | Re-arm every session’s slide trigger. | `timer:resetTriggers` |
| `start_session` | live | main | Start one session of the loaded schedule (moves a running service there too). | `timer:startSession` |
| `create_schedule` | change | main | Make a schedule (order of service) with its sessions, and load it. | `library:saveSchedule`, `timer:setSchedule`, store.saveSchedule |
| `update_schedule` | change | main | Rename a schedule, choose the timer it runs on, or replace its sessions (send them all, in order; an entry with an id keeps that session’s other settings). | `library:saveSchedule`, `timer:setSchedule` |
| `add_session` | change | main | Add a session to a schedule. | `library:saveSchedule`, `timer:setSchedule` |
| `update_session` | change | main | Change one session: name, minutes, start, kind, minister, notes, the presentation or playlist linked to it, trigger, auto live. | `library:saveSchedule`, `timer:setSchedule` |
| `remove_session` | change | main | Take a session out of a schedule. | `library:saveSchedule`, `timer:setSchedule` |
| `move_session` | change | main | Move a session to another place in its schedule. | `library:saveSchedule`, `timer:setSchedule` |
| `load_schedule` | change | main | Load a schedule (the order of service that runs). | `timer:setSchedule`, store.saveSchedule |
| `duplicate_schedule` | change | main | Copy a schedule (a template for next week). | `library:saveSchedule` |
| `delete_schedule` | destructive | main | Delete a schedule (to Recovery). Deleting the loaded one leaves an empty schedule loaded. | `library:deleteSchedule`, `timer:setSchedule` |
| `schedule_from_peer` | change | main | Copy the schedule another AutoSermon computer on the network has loaded. | `timer:scheduleFromPeer`, `library:saveSchedule`, `timer:setSchedule` |
| `schedule_from_image` | change | main | Read a photographed or scanned run sheet (an attached picture) into a schedule. | `ai:scheduleFromImage`, `library:saveSchedule`, `timer:setSchedule` |
| `start_service` | live | main | Run a service: the app follows the order of service, starts transcription and auto live (the header’s Run service). | `director:use`, `transcribe:start`, `director:start`, `timer:setSchedule`, store.setAutoLive |
| `stop_service` | live | main | Stop the app running the service (the screens stay as they are). | `director:stop` |
| `choose_service` | change | main | Choose the order of service and playlist the app will run (without starting): the schedule is loaded, where the header looks for it. | `director:use`, `timer:setSchedule` |
| `go_to_segment` | live | main | Move a running service to one of its sessions (it stays there until moved or handed back). | `director:goToSegment` |
| `resume_service` | live | main | Hand a service moved by hand back to the clock and the room. | `director:resume` |

### bible — Bible translations, scripture search and display

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `search_scripture` | read | main | Find verses by reference or words, and by topic when the search on the Bible screen is Online; returns the verse text. | `bible:search` |
| `set_translation` | change | main | Choose the Bible translation in use (searches, the browser, what goes on the screens). | `settings:patch`, store.setTranslation |
| `star_translation` | change | main | Star a translation (it shows first in the pickers) or unstar it. | `settings:patch` |
| `install_translation` | change | main | Download and install a free translation from the catalogue (read scope "catalog"). | `bible:install` |
| `buy_translation` | external | main | Open the store’s checkout for a licensed translation in the browser (the purchase happens there). | `bible:buy` |
| `uninstall_translation` | destructive | main | Remove an installed translation (not the last one). | `bible:uninstall` |
| `import_bible` | change | main | Install a translation from an attached Bible file (.asbible, OSIS, Zefania, USFX, JSON…). | `bible:importFile` |
| `build_search_index` | change | main | Build the meaning search index for a translation (better paraphrase and topic search). | `bible:buildIndex` |
| `open_chapter` | read | renderer | Open a chapter in the Bible tab’s browser. | store.loadChapter, store.setScreen, store.setVerseTab |
| `step_verse` | live | renderer | Put the next or previous verse up, beside the one on the screens (into the next or previous chapter at the ends), as → and ← do on the Bible screen. With no verse up it only moves the chapter browser’s selection. | store.stepVerse, store.moveVerse |
| `star_detection` | change | renderer | Star or unstar a verse in the Detected panel. | store.starDetection |

### transcription — Transcription, speech models, transcripts

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `start_transcription` | change | main | Start listening and transcribing (in the mode set, or the one given). | `transcribe:start`, store.toggleTranscription |
| `stop_transcription` | change | main | Stop transcribing. | `transcribe:stop` |
| `new_transcript` | change | renderer | Start a new transcript (the last one is kept in history). | `transcribe:newSession`, store.newTranscriptSession |
| `set_transcription_mode` | change | main | Choose how speech is recognised: local, cloud, or remote (another AutoSermon on the network). | `settings:patch` |
| `set_speech_model` | change | main | Choose the speech model Local mode runs (read scope "speech_models"). | `transcribe:localModels`, `settings:patch` |
| `install_speech_model` | change | main | Download a speech model. | `transcribe:installLocalModel` |
| `remove_speech_model` | destructive | main | Delete an installed speech model’s files (not the one in use). | `transcribe:removeLocalModel` |
| `benchmark_speech_model` | read | main | Time a speech model on this computer, to see whether it can keep up live. | `transcribe:benchmarkModel` |
| `setup_speech_model` | change | main | Install the speech model Local mode needs, as a new install does (Retry). | `transcribe:setupModel` |
| `set_transcription_language` | change | main | Set the language transcription listens for (en, es, fr, yo, …). | `settings:patch` |
| `set_microphone` | change | renderer | Choose the microphone transcription listens to (read scope "devices" lists them). | `settings:patch`, store.patchSettings |
| `test_remote_transcription` | read | main | Check that another AutoSermon can be reached for Remote mode. | `transcribe:testRemote` |
| `install_speech_engine` | change | main | Download the speech engine Local mode runs, for this computer. | `transcribe:installLocalEngine`, `transcribe:engineInstallable` |
| `choose_speech_engine` | change | main | Open a file picker for the operator to choose a whisper.cpp engine. | `transcribe:chooseLocalEngine` |
| `clear_speech_engine` | change | main | Forget the chosen speech engine and use the one AutoSermon provides. | `transcribe:clearLocalEngine` |
| `export_transcript` | change | main | Save a transcript as a file: text, subtitles (srt), JSON, or a summary document. | `transcribe:exportSession` |
| `delete_transcript` | destructive | main | Delete a transcript from history. | `transcribe:deleteSession` |
| `accept_request` | live | main | Carry out a request from the room that the app only offered. | `transcribe:requestAccept` |
| `undo_request` | live | main | Put back what a request from the room changed, while it can still be undone. | `transcribe:requestUndo` |
| `set_auto_live` | live | renderer | Turn the Auto live switch on or off, for everything, a running service included (off, it is still followed and nothing goes up or comes down by itself). To stop only verses (or only notes) going up by themselves, use set_auto_live_kinds. | `director:autoLive`, store.setAutoLive |
| `set_auto_live_kinds` | change | main | Choose what Auto live may put on the screens by itself besides the slides linked to a session: verses, points, applications, quotes, summaries. | `settings:patch` |

### live — The Live page: streaming and recording, the switcher (this computer or an ATEM), automatic switching and its rules

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `start_stream` | external, asks | main | Start the live stream: from this computer or the ATEM, to YouTube or the custom server, as Settings › Live says. | `stream:start` |
| `end_stream` | external, asks | main | End the live stream. | `stream:stop` |
| `install_stream_encoder` | external, asks | main | Download the encoder now (about 30 MB), rather than the first time the stream goes live. | `stream:installEncoder` |
| `forget_stream_key` | destructive | main | Forget the stored stream key (a new one is typed in Settings › Live). | `stream:clearKey` |
| `start_recording` | change | main | Start recording the program, with its sound: on this computer, or on the ATEM’s own disk (recorder.where). | `recorder:start` |
| `stop_recording` | change | main | Stop recording and save the file. | `recorder:stop` |
| `pause_recording` | change | main | Pause this computer’s recording, or go on with a paused one. | `recorder:pause` |
| `open_recordings_folder` | external | main | Open the recordings folder in the file browser. | `recorder:openFolder` |
| `atem_recording` | change | main | The ATEM’s own recording: its file name, every input recorded too (ISO models), or on to its other disk. | `stream:command` |
| `cut_to_source` | live | main | Put a source on air: a camera, the slides, a media player or another input. A cut, or the transition when transition is true. | `stream:program`, `stream:preview`, `stream:transition` |
| `preview_source` | change | main | Put a source on Preview, ready to take. | `stream:preview` |
| `take_preview` | live | main | Take Preview to air: Cut, or Auto (the transition). | `stream:cut`, `stream:transition` |
| `take_suggestion` | live | main | Take what automatic switching suggests (Assist mode) to air. | `stream:take` |
| `set_auto_switching` | change | main | Automatic switching: off, assist (its choice goes on Preview for the operator) or auto (it cuts by itself). | `stream:setAutoMode` |
| `switcher_transition` | change | main | The next transition: its style and effect, how long it takes, what it takes (background, keys), and Preview transition. | `stream:command` |
| `switcher_fader` | live | main | Move the fader bar to a point of the transition, as a hand on it does: 100 takes it to air. | `stream:command` |
| `fade_to_black` | live | main | FTB: fade the whole program to black, or back up from black; or set how long that takes. | `stream:command` |
| `switcher_key` | live | main | An upstream key: on or off air, its type (luma, chroma, pattern, DVE), what fills it, and its settings. | `stream:command` |
| `picture_in_picture` | live | main | Picture in picture: a source in a corner or half of the program (Key 1 as a box), on or off. | `stream:command` |
| `switcher_dsk` | live | main | A downstream key, over everything (lyrics, scripture, a logo): on, off, auto (fade it in or out), tie or untie, and what is in it. | `stream:command` |
| `super_source` | change | main | The super source: up to four sources in boxes over a background, as one picture. Its layout, background, border, and one box at a time. | `stream:command` |
| `switcher_media_player` | change | main | A media player of the switcher (MP1, MP2): the picture or video in it, play or stop, and Loop. | `stream:command` |
| `switcher_color` | change | main | The color of a color generator (Color 1, Color 2), for a plain background or a dip. | `stream:command` |
| `live_audio` | live | main | The Live page’s audio mixer: an input on, off or following its picture (AFV), its level and delay; the master level; the headphones. | `stream:command` |
| `camera_control` | live | main | A camera’s picture: gain, black level, iris, shutter, focus, zoom, white balance, tint, contrast or saturation; automatic where it can be; or reset it. | `stream:command` |
| `switcher_output` | live | main | Video out: what one of the switcher’s outputs shows (program, preview, multiview, clean feed or a source). | `stream:command` |
| `switcher_macro` | live | main | Run one of the switcher’s macros by name or number, or stop the one running; on an ATEM, record a new one. | `stream:command` |
| `connect_atem` | change | main | Use an ATEM as the switcher and connect to it (at the saved address, or this one, which is then saved). | `atem:connect` |
| `disconnect_atem` | change | main | Disconnect from the ATEM switcher. | `atem:disconnect` |
| `atem_multiview_window` | change | main | Choose what one window of the ATEM’s multiview shows (window 1 is the first). | `stream:command` |
| `add_switch_rule` | change | main | Add an automatic-switching rule: cover (nobody on a camera: cut away), activity (movement: cut to it) or event (the app does something: cut). | `settings:patch` |
| `update_switch_rule` | change | main | Change an automatic-switching rule: switch it on or off, or change its sources and seconds. | `settings:patch` |
| `move_switch_rule` | change | main | Move an automatic-switching rule up or down the order (the first that wants a source wins). | `settings:patch` |
| `remove_switch_rule` | change | main | Remove an automatic-switching rule. | `settings:patch` |

### media — Media library, shelves, stock media

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `import_media` | change | main | Put files into the media library: attached files onto a shelf, or open the file picker for the operator. | `media:import`, `media:move` |
| `update_media` | change | main | Rename a media file, or set how it fits the screen (Scale to Fit, Fill, Stretch, Blur, Custom). | `media:update` |
| `move_media` | change | main | Put media files on a shelf (null: unfiled). | `media:move` |
| `reorder_media` | change | main | Set the order of the files on a shelf (or of All media). | `media:reorder` |
| `create_shelf` | change | main | Make a media shelf. | `media:saveFolder` |
| `rename_shelf` | change | main | Rename a media shelf. | `media:saveFolder` |
| `delete_shelf` | destructive | main | Remove a media shelf; its files move up rather than vanishing. | `media:deleteFolder` |
| `delete_media` | destructive | main | Delete media files: the cue alone, or the file too. | `media:uses`, `media:delete` |
| `clean_up_media` | destructive | main | Clean Up Media: move the files nothing uses, and the media dock does not list, to the Recycle Bin. | `media:unused`, `media:cleanUp` |
| `reveal_media` | external | main | Show a media file in the computer’s file browser. | `media:reveal` |
| `search_stock` | read | main | Search the stock shelf for free pictures or videos. | `stock:search` |
| `save_stock` | change | main | Download a stock result into the media library. | `stock:save` |

### settings — Settings

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `add_input` | change | main | Add a video input (a camera or capture card the screens can show live) or an audio input (a sound input a video input can take its sound from), in Settings → Inputs. | `settings:patch` |
| `update_input` | change | main | Change a video or audio input: its name, device, and for video its resolution, frame rate, sound, mirror and framing (zoom, pan, tilt, Auto framing). | `settings:patch` |
| `remove_input` | change | main | Remove a video or audio input from Settings → Inputs; slides that show a removed video input show nothing there. | `settings:patch` |
| `set_setting` | change | main | Change one setting by its key (read scope "settings" shows them with their meaning). | `settings:patch` |
| `remove_ai_key` | destructive | main | Forget a stored AI provider key (a new one is typed in Settings › AI providers). | `settings:clearSecret` |
| `test_ai_provider` | read | main | Check that an AI provider answers with the key stored for it. | `ai:testProvider` |
| `reset_settings` | destructive | main | Put every setting back to its default (the library is untouched). | `settings:reset` |
| `export_settings` | change | main | Save the settings to a file. | `settings:export` |
| `import_settings` | destructive | main | Replace the settings with ones from a file (attached, or picked by the operator). | `settings:import` |

### data — Import, export, backup, restore, ProPresenter

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `backup` | change | main | Back up the whole library, media and settings to one file; without the media files it is a few megabytes, for a computer that already has them. | `doc:backup` |
| `restore_backup` | destructive | main | Restore a backup (attached, or picked by the operator); the library is replaced by the backup’s. | `doc:restore` |
| `export` | change | main | Save an item, a service (playlist with its items), a theme, templates or a schedule as an AutoSermon file to share. | `doc:export` |
| `export_slide_images` | change | main | Save every slide of an item as a picture. | `doc:exportSlideImages` |
| `import_files` | change | main | Import documents into the library: AutoSermon files, PowerPoint, ProPresenter, Word, PDF, text, lyrics (attached, or picked by the operator). | `doc:import`, `library:saveItem`, `library:deleteItem`, `library:purgeDeleted` |
| `import_service_documents` | change | main | Build a whole service from the documents a church sends before it: the run sheet and the song sheets together (a schedule and a playlist). | `service:import` |
| `import_text` | change | main | Turn pasted words into slides, through a text import template or by lines (Import text), as a new item or added to one. | `doc:importText`, `library:saveItem` |
| `scan_propresenter` | read | main | Look at a ProPresenter workspace: its libraries, media folders and playlists (the operator picks the folder when no path is given). | `propresenter:scan`, `propresenter:pickWorkspace` |
| `import_propresenter` | change | renderer | Import chosen libraries, media folders and playlists from a ProPresenter workspace (scan it first). Safe to run again. | `propresenter:sync`, `propresenter:scan`, store.runProPresenterSync |
| `cancel_propresenter_import` | change | main | Stop a running ProPresenter import (what is in stays). | `propresenter:cancelSync`, store.cancelProPresenterSync |

### network — Local server, web display, sync, phone pages

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `start_server` | change | main | Start the local server: the web display, the phone remote, the media upload page, sync and the API. | `server:start`, store.refreshServer |
| `stop_server` | change | main | Stop the local server, which switches the web display off too. | `server:stop`, `settings:patch` |
| `copy_link` | change | main | Copy a link to the clipboard: the web display, the phone remote, the media upload page or the API. | `server:status`, `system:clipboardWrite` |
| `set_sync` | change | main | Keep other AutoSermons in step: the sync mode and the other computers’ addresses. | `settings:patch` |

### midi — MIDI and hotkeys

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `add_midi_binding` | change | main | Make a MIDI note or controller do an action (next slide, clear, timer…). | `settings:patch` |
| `remove_midi_binding` | change | main | Remove a MIDI binding. | `settings:patch` |
| `set_hotkey` | change | main | Change a keyboard shortcut, or turn it on or off. | `settings:patch` |

### account — Account and plan

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `sign_in` | change | renderer | Open Settings › Account for the operator to sign in (they type their email and password there). | store.setSettingsPage |
| `sign_out` | change, asks | main | Sign this computer out of the AutoSermon account. | `account:signOut` |
| `refresh_account` | read | main | Re-read the plan and usage from the account. | `account:refresh`, store.refreshAccount |
| `open_workspace` | external | main | Open the account’s workspace in the browser (overview, billing, downloads). | `account:openWorkspace` |
| `open_billing` | external | main | Open the billing portal (change or cancel the plan) in the browser. Nothing is paid here. | `account:billingPortal`, `app:openExternal` |
| `upgrade_plan` | external | main | Open checkout for a plan in the browser. The operator pays there; nothing is bought here. | `account:checkout`, `app:openExternal` |
| `rename_device` | change | main | Rename this computer (here and in the workspace’s device list). | `account:renameDevice` |

### app — Updates, app windows, folders, permissions

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `check_updates` | read | main | Check for a new version. | `app:checkUpdates` |
| `download_update` | change | main | Download the new version without installing it. | `app:downloadUpdate` |
| `install_update` | change, asks | main | Install the downloaded update (AutoSermon restarts). | `app:installUpdate` |
| `restart_app` | change, asks | main | Restart AutoSermon. | `app:relaunch` |
| `quit_app` | change, asks | main | Quit AutoSermon. | `app:quit` |
| `window` | change | main | Minimize or maximize the AutoSermon window. | `window:minimize`, `window:maximize` |
| `open_url` | external | main | Open a web page in the browser (help pages, the church’s site). | `app:openExternal` |
| `open_app_folder` | external | main | Open one of AutoSermon’s folders in the file browser: data, library, media, recordings, logs. | `app:info`, `app:openPath` |
| `show_in_folder` | external | main | Show a file this conversation saved (an export, a backup) in its folder. | `app:showItemInFolder` |
| `request_permission` | change | main | Ask the computer for microphone or camera permission. | `system:requestPermission` |
| `copy_text` | change | main | Copy words to the clipboard. | `system:clipboardWrite` |

### ui — Navigation: screens, editors, selection

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `open_screen` | read | renderer | Open a main screen: service (Presentation), verses (Bible), timer (Schedule), live, settings. | store.setScreen, store.showPlaylist |
| `open_settings` | read | renderer | Open a Settings page (and tab). | store.setSettingsPage |
| `open_item` | read | renderer | Show an item’s slides on the Presentation screen, with a slide selected. | store.revealItem, store.showOpenItem, store.setScreen |
| `select_slide` | read | renderer | Select a slide of the item that is open. | store.selectSlide |
| `open_editor` | read | renderer | Open the slide editor on an item (at a slide). | store.openEditor |
| `open_reflow_editor` | read | renderer | Open the reflow editor on an item: every slide’s words in one list, to retype, split and join (at a slide). | store.openReflowEditor |
| `open_prop_editor` | read | renderer | Open the editor on a prop. | store.openOverlayEditor |
| `open_message_theme_editor` | read | renderer | Open the editor on a message theme. | store.openOverlayEditor |
| `open_theme_editor` | read | renderer | Open the editor on a theme, one that verses or AI notes are set in too. | store.openThemeEditor |
| `open_template_editor` | read | renderer | Open a text import template in its editor (Settings › Text import templates). | store.openTemplateEditor |
| `open_stage_layout_editor` | read | renderer | Open the stage layout editor (on a layout, for a stage screen). | store.openStageEditor |
| `open_playlist` | read | renderer | Open a playlist in the Library tab. | store.showPlaylist, store.setActivePlaylist |
| `open_folder` | read | renderer | Show a folder’s items in the Library tab. | store.setLibraryView |
| `open_window` | read | renderer | Open a window: media, translations, import text (paste words into slides), the AI slide builder, transcript history, shortcuts, quick timer, recovered changes, the tour, what’s new. | store.setOverlay |
| `close_windows` | read | renderer | Close every open window and editor, saving what is being edited. An editor whose changes could not be saved stays open. | store.closeOverlays |
| `set_view` | change | renderer | Show slides as a grid or a list, and how big the thumbnails are. | store.setView, store.setThumbWidth |
| `show_rail_tab` | read | renderer | Show Audio, Messages, Props, Stage, Timer or Macros in the right column of the Presentation and Bible screens. | store.setRailTab, store.setScreen |
| `set_bible_tab` | read | renderer | Switch the Bible screen between its chapter browser and the chat search. | store.setVerseTab, store.setScreen |

### assistant — The assistant itself

| Action | Risk | Runs | Does | Through |
| --- | --- | --- | --- | --- |
| `undo_last` | change | main | Undo the assistant’s last change (an item, prop, theme, look, schedule, setting or screen goes back to how it was). |  |

### Older tool names

Still answered when a model calls them by name: `navigate` → `open_screen`, `create_slides` → `create_item`, `go_live` → `show_slide`, `clear_output` → `clear`, `add_slides_to_item` → `add_slides`, `set_timer` → `set_timer`, `search_scripture` → `search_scripture`, `show_scripture` → `show_scripture`, `update_schedule` → `update_schedule`, `proofread` → `proofread`, `create_playlist` → `create_playlist`, `set_setting` → `set_setting`.

## Read scopes (61)

| Scope | Runs | Reads |
| --- | --- | --- |
| `library` | main | Folders and playlists with counts, and how many items and Recovery entries. |
| `items` | main | Library items (query, folderId, playlistId, kind, offset, limit). |
| `item` | main | One item (id) with its slides; slide (index) for one slide’s layers, background and actions; full for stored JSON. |
| `playlists` | main | Playlists (running orders), each with its playlist folder. |
| `playlistFolders` | main | Playlist folders, with what each holds. |
| `playlist` | main | One playlist (id): its entries in order, headings included. |
| `folders` | main | Library folders. |
| `recovery` | main | Deleted items, playlists and schedules that can be restored. |
| `templates` | main | Text import templates. |
| `search` | main | Search the library (query). |
| `props` | main | Props with their layers. |
| `prop` | main | One prop (id) with its layers; full for stored JSON. |
| `messages` | main | Messages, their words, fill-ins and themes. |
| `message_themes` | main | Message themes with their layers. |
| `message_theme` | main | One message theme (id). |
| `macros` | main | Macros with their actions, and the collections they are in, in order. |
| `themes` | main | Themes by category, with their text boxes; Scripture and AI notes hold the ones made for verses and AI notes. A screen or a look can also have no theme for its slides: As designed, slides as they were made. |
| `theme` | main | One theme (id). |
| `stage_layouts` | main | Stage layouts with their objects. |
| `stage_layout` | main | One stage layout (id). |
| `outputs` | main | The screens: role, theme (As designed when it has none), the themes verses and AI notes are set in with the boxes that take them, stage layout, what a live screen shows, colour, layers, monitor. |
| `looks` | main | Saved looks: each audience screen’s layers, theme (As designed is none: slides as they were made) and the themes verses and AI notes are set in, and which one is live. |
| `displays` | main | Monitors connected. |
| `program` | main | What is on the screens now: slide or verse, media, video input, props, messages, the audio playing, blackout, stage message. |
| `inputs` | main | Video inputs (cameras and capture cards the screens show live) and audio inputs, from Settings → Inputs; read scope "devices" lists what is plugged in. |
| `timer` | main | Every timer, with where it stands, the session running on it and what it does by itself; and the loaded schedule, with the timer it runs on and its current session. |
| `schedules` | main | Schedules (orders of service). |
| `schedule` | main | One schedule (id) with its sessions. |
| `director` | main | Whether the app is running the service, where it is, and the presentation or playlist each session follows. |
| `translations` | main | Installed Bible translations, the one in use and the starred ones. |
| `catalog` | main | Translations that can be installed or bought. |
| `verses` | main | The words of a passage (ref, translation). |
| `chapter` | main | A whole chapter (ref, translation). |
| `compare` | main | One passage in several translations (ref, query: "KJV,NIV"). |
| `transcription` | main | Transcription status and its settings. |
| `speech_models` | main | Speech models: installed, recommended, in use. |
| `speech_engine` | main | The local speech engine and graphics hardware. |
| `transcripts` | main | Past transcripts. |
| `transcript` | main | A transcript’s lines, verses and notes (id; the live one when left out). |
| `live` | main | The Live page: the stream and the recording, the switcher (this computer or an ATEM) with its sources, program and preview, transition, keys, media players, super source, audio mixer, cameras, outputs and macros, and automatic switching with its rules and what it sees. |
| `media` | main | Media files (query, kind, folderId for a shelf, offset, limit). |
| `media_shelves` | main | Media shelves. |
| `settings` | main | Settings with what each means (section: transcription, bible, ai, display, songs, props, voice, recovery, integrations, recorder (the recording), stream (the rest of the Live page), inputs, network, features, midi, hotkeys, account, ui). |
| `account` | main | Sign-in, plan and usage, and the plans there are. |
| `ai` | main | AI providers: which are connected and the one in use. |
| `server` | main | The local server: running, its links. |
| `network_peers` | main | Other AutoSermon computers on the network. |
| `midi` | main | MIDI bindings and settings. |
| `hotkeys` | main | Keyboard shortcuts. |
| `permissions` | main | Microphone, camera and network permission. |
| `app` | main | Version, platform, disk space, and whether PowerPoint is on this computer. |
| `attachments` | main | Files attached in this conversation. |
| `attachment_text` | main | The words of an attached text file (id). |
| `undo` | main | What undo_last can put back, newest last. |
| `devices` | renderer | Microphones, cameras and MIDI devices this computer has, with the ones chosen. |
| `fonts` | renderer | The fonts a text box can be set in: the ones that come with AutoSermon, and the ones installed on this computer. |
| `ui` | renderer | What the window has open: screen, settings page, item and slide selected, whether the deck shows the open playlist with the item at openEntry or the item on its own (deck), the item the operator has scrolled the deck to and the library highlights, while the open item stays the one Next and the toolbar act on (scrolledTo) and editors. |
| `detections` | renderer | Verses the transcript raised (the Detected panel), newest first, each with its version; heldBack marks a chapter heard without its verse, which Auto live leaves for the operator. |
| `notes` | renderer | AI notes from the sermon (the notes panel), newest first. |
| `requests` | renderer | Requests from the room the app heard, and what it did. |
| `updates` | renderer | Whether an update is available, downloading or ready. |

## IPC keys (278)

| Key | Covered by | Or excluded because |
| --- | --- | --- |
| `app:info` | `open_app_folder`, read `app` |  |
| `app:quit` | `quit_app` |  |
| `app:setUnsaved` | — | An editor saying it holds edits not saved yet, so closing the window saves them first; not an operator act. |
| `editor:keepDraft` | — | The editor keeping its own unsaved draft on disk as it changes, so a crash does not lose it; not an operator act. |
| `editor:dropDraft` | — | The editor letting its kept draft go once it is saved or discarded; not an operator act. |
| `editor:drafts` | — | The drafts kept for the next start to offer back (the editor and the recovery window read them); not an operator act. |
| `app:resume` | — | The operator window taking up the running service as it starts, after a crash or Reload; not an operator act. |
| `app:relaunch` | `restart_app` |  |
| `app:openExternal` | `open_billing`, `upgrade_plan`, `open_url` |  |
| `app:showItemInFolder` | `show_in_folder` |  |
| `app:openPath` | `open_app_folder` |  |
| `app:menu` | — | The title bar’s menu. Every entry in it is an action of its own here. |
| `app:menuClick` | — | The title bar’s menu. Every entry in it is an action of its own here. |
| `app:edit` | — | Undo, cut, paste and the rest on the text field that has the focus; the assistant sets values directly. |
| `app:checkUpdates` | `check_updates` |  |
| `app:downloadUpdate` | `download_update` |  |
| `app:installUpdate` | `install_update` |  |
| `app:reportError` | — | A window passing on an error it caught, for the error report; not an operator act. |
| `account:state` | read `account` |  |
| `account:signIn` | — | The browser sign-in shows the operator a code to enter; it is started from Settings › Account, which sign_in opens. |
| `account:cancelSignIn` | — | Part of the sign-in the operator carries out in Settings › Account. |
| `account:signOut` | `sign_out` |  |
| `account:refresh` | `refresh_account` |  |
| `account:checkout` | `upgrade_plan` |  |
| `account:billingPortal` | `open_billing` |  |
| `account:formAvailable` | — | Part of the sign-in form, which takes a password: the operator types it in Settings › Account. |
| `account:formSignIn` | — | Takes an email and password. Secrets never pass through the assistant; sign_in opens the form. |
| `account:formSendCode` | — | A sign-in code is the operator’s to receive and type, in Settings › Account. |
| `account:formSubmitCode` | — | A sign-in code is the operator’s to receive and type, in Settings › Account. |
| `account:formBeginReset` | — | Password resets belong to the operator, in Settings › Account. |
| `account:formSubmitReset` | — | Takes a new password. Secrets never pass through the assistant. |
| `account:openWorkspace` | `open_workspace` |  |
| `account:renameDevice` | `rename_device` |  |
| `window:minimize` | `window` |  |
| `window:maximize` | `window` |  |
| `window:close` | — | Closing the window quits AutoSermon; quit_app asks first. |
| `window:isMaximized` | — | Window chrome state, for the title bar’s button. |
| `window:isFullScreen` | — | Window chrome state, for the room the Mac window buttons need. |
| `settings:get` | read `settings`, read `inputs` |  |
| `settings:patch` | `set_default_theme`, `set_scripture_theme`, `set_notes_theme`, `add_input`, `update_input`, `remove_input`, `set_translation`, `star_translation`, `set_transcription_mode`, `set_speech_model`, `set_transcription_language`, `set_microphone`, `set_auto_live_kinds`, `add_switch_rule`, `update_switch_rule`, `move_switch_rule`, `remove_switch_rule`, `set_setting`, `stop_server`, `set_sync`, `add_midi_binding`, `remove_midi_binding`, `set_hotkey` |  |
| `settings:reset` | `reset_settings` |  |
| `settings:setSecret` | — | Takes an API key. Secrets are typed by the operator in Settings › AI providers, never through the assistant. |
| `settings:clearSecret` | `remove_ai_key` |  |
| `settings:export` | `export_settings` |  |
| `settings:import` | `import_settings` |  |
| `service:import` | `import_service_documents` |  |
| `library:snapshot` | — | The whole library in one answer (tens of megabytes for a large church); the read scopes page it instead. |
| `library:parts` | read `library`, read `items`, read `item`, read `playlists`, read `playlist`, read `folders`, read `recovery`, read `templates`, read `props`, read `messages`, read `message_themes`, read `themes`, read `stage_layouts`, read `schedules`, read `media_shelves`, read `macros`, read `timer` |  |
| `library:looks` | — | What an output window paints with; read scopes themes and stage_layouts cover it. |
| `library:saveItem` | `create_item`, `update_item`, `recap_slides`, `add_slides`, `add_media_slides`, `update_slide`, `delete_slides`, `disable_slides`, `set_go_to_next`, `move_slide`, `duplicate_slide`, `add_layer`, `update_layer`, `remove_layer`, `arrange_layer`, `set_slide_actions`, `add_slide_action`, `remove_slide_action`, `apply_theme`, `import_files`, `import_text` |  |
| `library:saveItems` | — | One change to a selection of items saved in one call; update_item and apply_theme make the same change to each. |
| `library:deleteItem` | `delete_item`, `import_files` |  |
| `library:restoreItem` | `restore_deleted` |  |
| `library:purgeDeleted` | `purge_deleted`, `import_files` |  |
| `library:duplicateItem` | `duplicate_item` |  |
| `library:duplicateFolder` | `duplicate_folder` |  |
| `library:duplicatePlaylistFolder` | `duplicate_playlist_folder` |  |
| `library:savePlaylist` | `create_item`, `duplicate_item`, `create_playlist`, `update_playlist`, `add_to_playlist`, `remove_from_playlist`, `reorder_playlist`, `add_playlist_heading`, `rename_playlist_heading` |  |
| `library:deletePlaylist` | `delete_playlist` |  |
| `library:saveFolder` | `create_folder`, `update_folder` |  |
| `library:deleteFolder` | `delete_folder` |  |
| `library:savePlaylistFolder` | `create_playlist_folder`, `rename_playlist_folder` |  |
| `library:deletePlaylistFolder` | `delete_playlist_folder` |  |
| `library:arrangePlaylists` | `move_playlist` |  |
| `library:saveTheme` | `add_layer`, `update_layer`, `remove_layer`, `arrange_layer`, `create_theme`, `update_theme`, `duplicate_theme` |  |
| `library:deleteTheme` | `delete_theme` |  |
| `library:saveTemplate` | `create_template`, `update_template` |  |
| `library:deleteTemplate` | `delete_template` |  |
| `library:saveSchedule` | `create_schedule`, `update_schedule`, `add_session`, `update_session`, `remove_session`, `move_session`, `duplicate_schedule`, `schedule_from_peer`, `schedule_from_image` |  |
| `library:deleteSchedule` | `delete_schedule` |  |
| `library:saveThemeCategory` | `create_theme_category`, `rename_theme_category` |  |
| `library:deleteThemeCategory` | `delete_theme_category` |  |
| `library:search` | `search_library`, read `search` |  |
| `library:saveStageLayout` | `create_stage_layout`, `update_stage_layout`, `add_stage_object`, `update_stage_object`, `remove_stage_object` |  |
| `library:deleteStageLayout` | `delete_stage_layout` |  |
| `library:duplicateStageLayout` | `duplicate_stage_layout` |  |
| `macros:save` | `create_macro`, `update_macro`, `duplicate_macro` |  |
| `macros:delete` | `delete_macro` |  |
| `macros:saveCollections` | `duplicate_macro`, `macro_collection`, `place_macro` |  |
| `props:list` | — | The props list; read scope props reads the same records with the rest of the library. |
| `props:save` | `update_slide`, `add_layer`, `update_layer`, `remove_layer`, `arrange_layer`, `create_prop`, `update_prop`, `duplicate_prop` |  |
| `props:delete` | `delete_prop` |  |
| `messages:save` | `create_message`, `update_message` |  |
| `messages:delete` | `delete_message` |  |
| `messages:saveTheme` | `update_slide`, `add_layer`, `update_layer`, `remove_layer`, `arrange_layer`, `create_message_theme`, `update_message_theme` |  |
| `messages:deleteTheme` | `delete_message_theme` |  |
| `doc:export` | `export` |  |
| `doc:import` | `import_files` |  |
| `doc:hasPowerPoint` | read `app` |  |
| `doc:textIsLyrics` | read `app` |  |
| `doc:exportSlideImages` | `export_slide_images` |  |
| `doc:importText` | `import_text` |  |
| `doc:openDialog` | — | A file picker for another screen’s flow. The assistant takes files as attachments, and the import actions open their own pickers. |
| `doc:readTextFile` | read `attachment_text` |  |
| `doc:backup` | `backup` |  |
| `doc:restore` | `restore_backup` |  |
| `propresenter:scan` | `scan_propresenter`, `import_propresenter` |  |
| `propresenter:pickWorkspace` | `scan_propresenter` |  |
| `propresenter:sync` | `import_propresenter` |  |
| `propresenter:cancelSync` | `cancel_propresenter_import` |  |
| `media:list` | read `media` |  |
| `media:urls` | — | Where the windows load media from, for painting; nothing to read or do. |
| `media:import` | `import_media`, attachment intake |  |
| `media:uses` | `delete_media` |  |
| `media:delete` | `delete_media` |  |
| `media:unused` | `clean_up_media` |  |
| `media:cleanUp` | `clean_up_media` |  |
| `media:url` | — | Where a window loads one file from, for painting; nothing to read or do. |
| `media:reveal` | `reveal_media` |  |
| `media:update` | `update_media` |  |
| `media:move` | `import_media`, `move_media` |  |
| `media:reorder` | `reorder_media` |  |
| `media:saveFolder` | `create_shelf`, `rename_shelf` |  |
| `media:deleteFolder` | `delete_shelf` |  |
| `media:previews` | attachment intake |  |
| `stock:search` | `search_stock` |  |
| `stock:save` | `save_stock` |  |
| `bible:translations` | read `translations` |  |
| `bible:catalog` | read `catalog` |  |
| `bible:install` | `install_translation` |  |
| `bible:uninstall` | `uninstall_translation` |  |
| `bible:importFile` | `import_bible` |  |
| `bible:books` | — | The book list for the browser’s picker; references are parsed instead. |
| `bible:chapter` | read `chapter` |  |
| `bible:verses` | `show_scripture`, read `verses` |  |
| `bible:parseRef` | `show_scripture`, read `verses`, read `chapter` |  |
| `bible:search` | `search_scripture` |  |
| `bible:compare` | read `compare` |  |
| `bible:buildIndex` | `build_search_index` |  |
| `bible:exportDetections` | — | A text file of this session’s own detected verses; the assistant already reads every one of them whole through read scope "detections" and can give them back in its own reply, which does not need a file. |
| `bible:buy` | `buy_translation` |  |
| `transcribe:start` | `start_service`, `start_transcription` |  |
| `transcribe:stop` | `stop_transcription` |  |
| `transcribe:pushAudio` | — | The window’s microphone stream to the recogniser, not something a person does. |
| `transcribe:pushText` | — | Text pushed by a driver that recognises in the window, not something a person does. |
| `transcribe:newSession` | `new_transcript` |  |
| `transcribe:requestUndo` | `undo_request` |  |
| `transcribe:requestAccept` | `accept_request` |  |
| `transcribe:sessions` | read `transcripts` |  |
| `transcribe:session` | read `transcript` |  |
| `transcribe:deleteSession` | `delete_transcript` |  |
| `transcribe:exportSession` | `export_transcript` |  |
| `transcribe:detect` | — | Detection over a block of text, for the LAN API and tests; the transcript is checked as it is heard. |
| `transcribe:devices` | — | Always empty: the window lists devices (read scope devices). |
| `transcribe:localModels` | `set_speech_model`, read `speech_models` |  |
| `transcribe:installLocalModel` | `install_speech_model` |  |
| `transcribe:benchmarkModel` | `benchmark_speech_model` |  |
| `transcribe:localEngine` | read `speech_engine` |  |
| `transcribe:gpu` | read `speech_engine` |  |
| `transcribe:chooseLocalEngine` | `choose_speech_engine` |  |
| `transcribe:clearLocalEngine` | `clear_speech_engine` |  |
| `transcribe:installLocalEngine` | `install_speech_engine` |  |
| `transcribe:engineInstallable` | `install_speech_engine`, read `speech_engine` |  |
| `transcribe:removeLocalModel` | `remove_speech_model` |  |
| `transcribe:testRemote` | `test_remote_transcription` |  |
| `transcribe:status` | read `transcription` |  |
| `transcribe:setupModel` | `setup_speech_model` |  |
| `program:show` | `show_slide`, `show_scripture` |  |
| `program:clear` | `clear` |  |
| `program:showVideoInput` | `show_video_input` |  |
| `program:clearVideoInput` | `clear` |  |
| `program:playAudio` | `play_audio` |  |
| `program:audioTransport` | `audio_controls` |  |
| `program:clearAudio` | `clear` |  |
| `program:retranslate` | `retranslate_live` |  |
| `program:showMedia` | `show_media` |  |
| `program:clearMedia` | `clear` |  |
| `program:mediaTransport` | `media_controls` |  |
| `program:clearSlide` | `clear` |  |
| `program:setLive` | `set_output_live` |  |
| `program:setStageLive` | `set_stage_live` |  |
| `program:blackout` | — | What the HTTP API and a followed computer black the screens out with; in the app Clear all does it (clear). |
| `program:setDisplay` | `set_output_display` |  |
| `program:stageMessage` | `show_stage_message`, `clear_stage_message` |  |
| `program:stageLayout` | `set_stage_layout` |  |
| `program:showProp` | `show_prop` |  |
| `program:hideProp` | `hide_prop` |  |
| `program:toggleProp` | `toggle_prop` |  |
| `program:clearProps` | `clear` |  |
| `program:triggerMacro` | `run_macro` |  |
| `program:runStartupMacros` | — | Runs the macros set to run at startup, once, as the window first opens; run_macro runs any one of them. |
| `program:showMessage` | `show_message` |  |
| `program:hideMessage` | `hide_message` |  |
| `program:toggleMessage` | `toggle_message` |  |
| `program:clearMessages` | `clear` |  |
| `program:outputs` | read `outputs` |  |
| `program:addOutput` | `add_output` |  |
| `program:removeOutput` | `remove_output` |  |
| `program:updateOutput` | `set_scripture_theme`, `set_notes_theme`, `update_output` |  |
| `program:setupScreens` | `setup_screens` |  |
| `program:displays` | read `displays` |  |
| `program:identifyScreens` | `identify_screens` |  |
| `program:state` | read `program` |  |
| `program:snapshot` | — | A picture of the output for previews; the assistant reads the program state instead. |
| `program:looks` | read `looks` |  |
| `program:applyLook` | `use_look` |  |
| `program:saveLook` | `set_scripture_theme`, `set_notes_theme`, `update_look` |  |
| `program:newLook` | `new_look` |  |
| `program:removeLook` | `remove_look` |  |
| `director:state` | read `director` |  |
| `director:start` | `start_service` |  |
| `director:stop` | `stop_service` |  |
| `director:autoLive` | `set_auto_live` |  |
| `director:use` | `start_service`, `choose_service` |  |
| `director:goToSegment` | `go_to_segment` |  |
| `director:resume` | `resume_service` |  |
| `timers:save` | `set_timer`, `create_timer`, `update_timer` |  |
| `timers:delete` | `delete_timer` |  |
| `timers:states` | read `timer` |  |
| `timers:start` | `set_timer`, `start_timer`, `create_timer` |  |
| `timers:pause` | `pause_timer` |  |
| `timers:reset` | `set_timer`, `reset_timer` |  |
| `timer:set` | `set_timer_options` |  |
| `timer:start` | `start_timer` |  |
| `timer:pause` | `pause_timer` |  |
| `timer:reset` | `reset_timer` |  |
| `timer:startSession` | `start_session` |  |
| `timer:next` | `timer_next` |  |
| `timer:setSchedule` | `create_schedule`, `update_schedule`, `add_session`, `update_session`, `remove_session`, `move_session`, `load_schedule`, `delete_schedule`, `schedule_from_peer`, `schedule_from_image`, `start_service`, `choose_service` |  |
| `timer:resetTriggers` | `reset_triggers` |  |
| `timer:state` | read `timer` |  |
| `timer:scheduleFromPeer` | `schedule_from_peer` |  |
| `recorder:start` | `start_recording` |  |
| `recorder:stop` | `stop_recording` |  |
| `recorder:pause` | `pause_recording` |  |
| `recorder:writeChunk` | — | The stream window handing its recording to the file; plumbing between windows. |
| `recorder:status` | read `live` |  |
| `recorder:openFolder` | `open_recordings_folder` |  |
| `stream:state` | read `live` |  |
| `stream:setKey` | — | The stream key is a secret the operator types into Settings › Live; it never passes through the assistant. |
| `stream:clearKey` | `forget_stream_key` |  |
| `stream:start` | `start_stream` |  |
| `stream:stop` | `end_stream` |  |
| `stream:installEncoder` | `install_stream_encoder` |  |
| `stream:preview` | `cut_to_source`, `preview_source` |  |
| `stream:program` | `cut_to_source` |  |
| `stream:cut` | `take_preview` |  |
| `stream:transition` | `cut_to_source`, `take_preview` |  |
| `stream:take` | `take_suggestion` |  |
| `stream:command` | `atem_recording`, `switcher_transition`, `switcher_fader`, `fade_to_black`, `switcher_key`, `picture_in_picture`, `switcher_dsk`, `super_source`, `switcher_media_player`, `switcher_color`, `live_audio`, `camera_control`, `switcher_output`, `switcher_macro`, `atem_multiview_window` |  |
| `stream:setAutoMode` | `set_auto_switching` |  |
| `stream:graphicsCover` | — | The graphics screen telling the stream whether a look fills it, for the cut to the ATEM’s graphics input; plumbing between windows (the settings are stream.atem.graphics*). |
| `stream:watch` | — | The Live page saying it is open, so the stream window runs its cameras; not an operator act. |
| `stream:visionFiles` | — | The stream window fetching its person detector; plumbing between windows. |
| `inputs:showing` | — | A window saying which video inputs it shows, so Auto framing runs only for those; plumbing between windows. |
| `inputs:inUse` | — | The operator window asking which video inputs are on show, for Auto framing; plumbing between windows. |
| `inputs:framing` | — | The operator window telling the screens where Auto framing aims each camera; update_input turns it on. |
| `stream:engineChunk` | — | The stream window handing its recording to the encoder; plumbing between windows. |
| `stream:engineStatus` | — | The stream window reporting its devices; plumbing between windows. |
| `stream:engineSignals` | — | The stream window reporting what each camera shows; plumbing between windows. |
| `stream:engineFrame` | — | The stream window sending a still to the online vision model; plumbing between windows. |
| `stream:engineLevels` | — | The stream window reporting how loud each sound is, for the meters; plumbing between windows. |
| `atem:connect` | `connect_atem` |  |
| `atem:disconnect` | `disconnect_atem` |  |
| `ai:providers` | read `ai` |  |
| `ai:models` | read `ai` |  |
| `ai:complete` | — | The assistant’s own model calls. |
| `ai:cancel` | — | The assistant’s own model calls; Stop uses ai:assistantStop. |
| `ai:reach` | — | Whether the provider answered; the assistant finds out by asking it. |
| `ai:assistant` | — | The assistant itself. |
| `ai:assistantResult` | — | The assistant itself: the window’s answers to its calls. |
| `ai:assistantConfirm` | — | The assistant itself: the operator’s answer to a confirmation card. |
| `ai:assistantAttach` | — | The assistant itself: files given to it in the drawer. |
| `ai:assistantStop` | — | The assistant itself: Stop. |
| `ai:slidesFromText` | — | The assistant writes slides itself; a text import template that uses AI is reached through import_text. |
| `ai:recapSlides` | `recap_slides` |  |
| `ai:proofread` | `proofread` |  |
| `ai:scheduleFromImage` | `schedule_from_image` |  |
| `ai:testProvider` | `test_ai_provider` |  |
| `server:start` | `start_server` |  |
| `server:stop` | `stop_server` |  |
| `server:status` | `copy_link`, read `server` |  |
| `server:scan` | read `network_peers` |  |
| `system:permissions` | read `permissions` |  |
| `system:requestPermission` | `request_permission` |  |
| `system:disk` | read `app` |  |
| `system:clipboardWrite` | `copy_link`, `copy_text` |  |
| `system:clipboardRead` | — | Reading the clipboard would hand the model whatever was copied last, a password included. |

## Store actions (124)

The screens’ store actions (`AppActions` in src/renderer/src/store/index.ts), each with the actions that do the same thing or the reason it is not offered.

| Store action | Covered by | Or excluded because |
| --- | --- | --- |
| `boot` | — | Starting the window. |
| `handleEvent` | — | Events from the main process. |
| `refreshAccount` | `refresh_account` | |
| `patchSettings` | `set_setting`, `set_microphone` | |
| `savePanelSizes` | — | Panel sizes are dragged, not chosen. |
| `setScreen` | `open_screen` | |
| `setLeftTab` | `open_folder`, `open_playlist` | |
| `setLibraryView` | `open_folder` | |
| `showPlaylist` | `open_playlist` | |
| `setVerseTab` | `set_bible_tab` | |
| `setRailTab` | `show_rail_tab` | |
| `setProgramWatching` | — | Which screen the Program preview mirrors: a view, not a change. |
| `setSettingsPage` | `open_settings`, `sign_in` | |
| `openTemplateEditor` | `open_template_editor` | |
| `setActiveItem` | `open_item` | |
| `showOpenItem` | `open_item` | |
| `setDeckReading` | — | The library highlighting the item the deck has been scrolled to; it changes nothing else, and read scope ui gives it (scrolledTo). |
| `revealItem` | `open_item` | |
| `setActivePlaylist` | `open_playlist` | |
| `selectSlide` | `select_slide`, `open_item` | |
| `setView` | `set_view` | |
| `setThumbWidth` | `set_view` | |
| `saveThumbWidth` | `set_view` | |
| `setSlideFilter` | — | A filter typed over the slide grid; read scope item and search_library find slides. |
| `refreshLibrary` | — | The window following the library; it does so on every change. |
| `saveItem` | `update_item`, `update_slide` | |
| `updateItem` | `update_item`, `update_slide`, `add_slides`, `delete_slides` | |
| `updateItems` | `update_item`, `apply_theme` | |
| `deleteItem` | `delete_item` | |
| `deleteItems` | `delete_item` | |
| `duplicateItem` | `duplicate_item` | |
| `duplicateFolder` | `duplicate_folder` | |
| `duplicatePlaylistFolder` | `duplicate_playlist_folder` | |
| `createItem` | `create_item` | |
| `addSlides` | `add_slides`, `add_media_slides`, `duplicate_slide` | |
| `addNewSlides` | `add_slides` | |
| `fileSlides` | `create_item`, `add_slides` | |
| `updateSlide` | `update_slide`, `update_layer`, `add_layer`, `remove_layer` | |
| `updateSlides` | `update_slide`, `disable_slides`, `apply_theme` | |
| `removeSlide` | `delete_slides` | |
| `moveSlide` | `move_slide` | |
| `savePlaylist` | `update_playlist`, `add_to_playlist`, `remove_from_playlist`, `reorder_playlist`, `add_playlist_heading` | |
| `deletePlaylist` | `delete_playlist` | |
| `createPlaylist` | `create_playlist` | |
| `savePlaylistFolder` | `create_playlist_folder`, `rename_playlist_folder` | |
| `deletePlaylistFolder` | `delete_playlist_folder` | |
| `arrangePlaylists` | `move_playlist` | |
| `saveTheme` | `create_theme`, `update_theme`, `duplicate_theme` | |
| `saveProp` | `create_prop`, `update_prop`, `duplicate_prop` | |
| `saveMacro` | `create_macro`, `update_macro`, `duplicate_macro` | |
| `deleteMacro` | `delete_macro` | |
| `saveMacroCollections` | `macro_collection`, `place_macro` | |
| `triggerMacro` | `run_macro` | |
| `saveTimer` | `set_timer`, `create_timer`, `update_timer` | |
| `deleteTimer` | `delete_timer` | |
| `deleteProp` | `delete_prop` | |
| `saveMessage` | `create_message`, `update_message` | |
| `deleteMessage` | `delete_message` | |
| `saveMessageTheme` | `create_message_theme`, `update_message_theme` | |
| `deleteMessageTheme` | `delete_message_theme` | |
| `saveStageLayout` | `create_stage_layout`, `update_stage_layout`, `add_stage_object`, `update_stage_object`, `remove_stage_object` | |
| `deleteStageLayout` | `delete_stage_layout` | |
| `duplicateStageLayout` | `duplicate_stage_layout` | |
| `openStageEditor` | `open_stage_layout_editor` | |
| `closeStageEditor` | `close_windows` | |
| `openOverlayEditor` | `open_prop_editor`, `open_message_theme_editor` | |
| `closeOverlayEditor` | `close_windows` | |
| `deleteTheme` | `delete_theme` | |
| `applyTheme` | `apply_theme` | |
| `saveTemplate` | `create_template`, `update_template` | |
| `deleteTemplate` | `delete_template` | |
| `saveThemeCategory` | `create_theme_category`, `rename_theme_category` | |
| `deleteThemeCategory` | `delete_theme_category` | |
| `saveSchedule` | `create_schedule`, `update_schedule`, `load_schedule` | |
| `goLive` | `show_scripture`, `show_detection`, `show_ai_note` | |
| `goLiveSlide` | `show_slide` | |
| `clearLive` | `clear` | |
| `showMedia` | `show_media` | |
| `clearMedia` | `clear` | |
| `clearSlide` | `clear` | |
| `clearProps` | `clear` | |
| `clearMessages` | `clear` | |
| `clearVideoInput` | `clear` | |
| `clearAudio` | `clear` | |
| `setAudience` | `set_output_live` | |
| `setStage` | `set_stage_live` | |
| `liveSlideAt` | — | Where the screens are, for Next and Back; read scope program says it. |
| `nextSlide` | `next_slide` | |
| `stepVerse` | `step_verse` | |
| `moveVerse` | `step_verse`, `open_chapter` | |
| `prevSlide` | `previous_slide` | |
| `setDisplay` | `set_output_display` | |
| `toggleTranscription` | `start_transcription`, `stop_transcription` | |
| `newTranscriptSession` | `new_transcript` | |
| `setDetFilter` | — | A filter over the Detected panel; read scope detections lists them. |
| `setAutoLive` | `set_auto_live` | |
| `starDetection` | `star_detection` | |
| `setTranscriptQuery` | — | A filter typed over the transcript; read scope transcript gives the lines. |
| `setAutoScroll` | — | Whether the transcript follows its newest line: a view, not a change. |
| `setTranslation` | `set_translation` | |
| `runSearch` | `search_scripture` | |
| `loadChapter` | `open_chapter` | |
| `setBibleRef` | `open_chapter` | |
| `setCurrentVerse` | `open_chapter` | |
| `setBibleSearchLocal` | `set_setting` | |
| `setUpdateHistory` | `set_setting` | |
| `clearHistory` | — | Clears the Chat tab’s past searches on screen; nothing is kept to lose or change. |
| `addToHistory` | — | Mirrors a found or sent-live verse into the Chat tab’s search history on its own, by the two settings that govern it; search_scripture is what a search asks for by hand. |
| `refreshTimer` | — | The window following the schedule; it does so on every change. |
| `setOverlay` | `open_window` | |
| `closeOverlays` | `close_windows` | |
| `openEditor` | `open_editor` | |
| `openThemeEditor` | `open_theme_editor` | |
| `openReflowEditor` | `open_reflow_editor` | |
| `sendAssistant` | — | The assistant itself. |
| `answerAssistant` | — | The assistant itself. |
| `stopAssistant` | — | The assistant itself. |
| `attachToAssistant` | — | The assistant itself. |
| `removeAssistantAttachment` | — | The assistant itself. |
| `clearAssistant` | — | The assistant itself. |
| `runProPresenterSync` | `import_propresenter` | |
| `cancelProPresenterSync` | `cancel_propresenter_import` | |
| `takeLanguage` | `set_setting` | |
| `refreshServer` | `start_server`, `stop_server` | |
| `refreshProviders` | `test_ai_provider` | |
