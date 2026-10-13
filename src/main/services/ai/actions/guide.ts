/**
 * The shapes `describe` explains alongside an action's arguments: the
 * canvas, layers of every kind, text styles, backgrounds, slides, slide
 * actions, stage objects and sessions. Kept beside the builders that read
 * them (build.ts), in words a model follows.
 */

export const CANVAS_GUIDE =
  'Canvas: every slide, prop, message theme and stage layout is 1920×1080. rect = {x, y, w, h} in pixels from the top-left. ' +
  'Instead of rect, give position (top-left, top, top-right, left, center, right, bottom-left, bottom, bottom-right, full) with size ' +
  '(small | medium | large | {w, h} | a fraction of the screen width like 0.15) and margin (pixels from the edge, default 48). ' +
  'For pictures, small ≈ 240 px wide, medium ≈ 400, large ≈ 640, and the height follows the picture’s own proportions.'

export const STYLE_GUIDE =
  'Text style fields (all optional; only the ones given change): fontFamily ("Geist", "Inter", "Playfair Display", "Geist Mono", any installed font), ' +
  'fontSize (pixels on the canvas, or null to fit the box), fontWeight (400 regular, 600, 700 bold, 800), italic, underline, strikethrough, color (CSS), ' +
  'align (left|center|right|justify), verticalAlign (top|middle|bottom), lineHeight (1.2), letterSpacing (em, 0.04), textTransform (none|uppercase|lowercase|capitalize), ' +
  'list (none|bullet|number), autofit (off|both|shrink), padding (px), boxBackground (CSS colour behind the words, or null), boxOpacity (0–100), boxRadius (px, rounds the background’s corners), ' +
  'stroke ({width, color} or null), shadow ({x, y, blur, color} or null), highlightColor.'

export const LAYER_GUIDE =
  'A layer: {kind, name?, rect | position+size+margin, rotation? (degrees clockwise), opacity? (0–1), visible?, locked? (stays where it is in the editor), entrance? (fade|rise|zoom|none: how it comes on as its slide appears, after the layers under it), showWhen? (its Visibility: {match: all|any, conditions: [{box: a text box’s name, test: has-text|no-text}]}, shown on the screens only while they hold, e.g. a theme’s accent bar with {match: all, conditions: [{box: Text, test: has-text}]}; null: always)} plus, by kind — ' +
  'text: {text, style?, scroll? (true for a left-running ticker, or {direction: left|right|up|down, speed (px/s, 10–800), repeat, gap, joinLines, separator, featherStart, featherEnd, start: auto|visible}), highlights? (phrases in highlightColor), linkedKey?}; ' +
  'image / video: {assetId (from an attachment or read "media"), fit? (contain = scale to fit, cover = fill, fill = stretch, blur, custom), crop?, radius?, and for video loop?, autoplay?, muted? (false plays its sound on the audience screens)}; ' +
  'shape: {shape (rectangle|rounded|circle|ellipse|triangle|star|arrow), fill (CSS), stroke? ({width, color} or null), radius?}; ' +
  'timer: {format (ms|hms), showSessionName?, hideWhenInactive?, onEnd (zero|hide), onOverrun (color|blink), style?} — shows the app’s timer; ' +
  'icon: {glyph (one character or emoji), color}; html: {html, css}; ' +
  'videoInput: {inputId (a camera or capture card from read "inputs", shown live), fit? (contain|cover|fill), radius?}. ' +
  'A ticker is usually a shape layer as the bar with a text layer over it with scroll: true. Layers are listed back to front. ' +
  'A text box’s name is what a slide theme styles it by: name the words Text, a heading Title, then Subtitle or Reference.'

export const THEME_GUIDE =
  'A slide theme styles each text box of a slide by name: its main box, Text (textStyle, textRect and the text fields), and its named textBoxes (Title, Subtitle, Reference, or a church’s own names). ' +
  'A slide’s box takes the theme box of the same name (case and dashes ignored), else one whose name says it is the same kind ("points-title" is a Title), else Text.'

export const BACKGROUND_GUIDE =
  'A background: a CSS colour ("#0b1d3a"), a CSS gradient ("linear-gradient(…)"), "none" (see-through: the media layer or black shows), ' +
  'or {assetId, fit?, dim? (0–1 darkening)} for a picture or video from the media library — only when the operator asks for a background. ' +
  'A picture or video put on a slide is otherwise an image or video layer ({kind: image|video, assetId, position: "full", fit: "cover"} fills the slide).'

export const SLIDE_GUIDE =
  'A slide: {text?, title?, group? ("Verse 1", "Chorus"), notes?, background?, layers?, transition? ({kind: none|fade|slide|zoom, duration ms}), textStyle? (style of the words when text is given)} — ' +
  'or just a string of its words. Words alone make the app’s own text slide, which the item’s theme then styles; add layers for anything else. ' +
  'A picture or video on a slide is an image or video layer; background takes one only when the operator says background.'

export const SLIDE_ACTION_GUIDE =
  'Slide actions run when the slide goes live: {kind:"clear", target: all|slide|media|props|messages|videoInput|audio}; {kind:"media", assetId}; {kind:"prop", propId, show}; ' +
  '{kind:"message", messageId, show}; {kind:"timer", op: start|pause|reset|next, sessionId? (start: that session of the loaded schedule)}; ' +
  '{kind:"stage-layout", layoutId, outputId? (null: every stage screen)}; {kind:"stage-message", text (null takes it down)}.'

export const STAGE_OBJECT_GUIDE =
  'A stage object: {kind (current-slide, next-slide, current-text, next-text, notes, clock, timer, message, item, group, text, output), rect | position+size, ' +
  'style? (text style), text? (for text), outputId? (for output: another screen; for current-slide and next-slide: the audience screen whose theme and look the picture is drawn in, left out: the first screen that is on), caption?, visible?, rotation?, opacity?, border? ({width, color}), boxShadow?, radius?, ' +
  'showWhen? ({match: all|any, conditions: [{source: current-text|next-text|notes|message|group|timer, test: has-text|no-text|running|stopped}]}), ' +
  'clock? ({hours: 12|24, seconds}), timer? ({format: ms|hms, showName, overrunColor}), flash? ({on, color} for the message box)}.'

/** Which guides an action's arguments need, by what they take. */
export const guidesFor = (name: string, domain: string): string[] => {
  const out: string[] = []
  const layered = /layer|prop|message_theme|theme|slide|item|stage_object|stage_layout/.test(name)
  if (layered || domain === 'stage') out.push(CANVAS_GUIDE)
  if (/layer|create_prop|create_message_theme|create_theme|add_slides|create_item|update_slide/.test(name)) out.push(LAYER_GUIDE)
  if (/layer|theme|layout|stage|slides|create_item|update_slide/.test(name)) out.push(STYLE_GUIDE)
  if (/theme|slide|prop|item|layout/.test(name)) out.push(BACKGROUND_GUIDE)
  if (/add_slides|create_item/.test(name)) out.push(SLIDE_GUIDE)
  if (/slide_action/.test(name)) out.push(SLIDE_ACTION_GUIDE)
  if (/^(create|update)_theme$/.test(name)) out.push(THEME_GUIDE)
  if (/stage_object|create_stage_layout/.test(name)) out.push(STAGE_OBJECT_GUIDE)
  return out
}
