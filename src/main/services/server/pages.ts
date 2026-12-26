/**
 * Every HTML page the LAN server serves, as self-contained template strings.
 *
 * The pages ship with zero external assets: a phone on the church wifi has no
 * route to the internet in a lot of buildings, so all CSS/JS is inline and all
 * media comes back through our own /asset route. The bodies are written with
 * `String.raw` so backslashes survive verbatim — that means no backticks and no
 * `${` sequences may appear inside them; placeholders are `__NAME__` tokens
 * substituted by `fill()`.
 */

import { tr, trx, appLanguage, pageLanguage } from '../../../shared/i18n'
import { decimalMark, inBytes } from '../../../shared/units'
import { ENTRANCE_EASING, ENTRANCE_MS, ENTRANCE_RISE, ENTRANCE_STAGGER_MS, ENTRANCE_ZOOM_FROM } from '../../../shared/entrance'
import { SESSION_TIMER_ID } from '../../../shared/timers'
import { EASE_CSS, FLOAT_TRAVEL, MOTION_BLUR, MOTION_TRAVEL, MOTION_ZOOM_FROM, SHINE_MASK, SIZE_FROM, TICK_ANIMATION, TURN_FROM, motionKeyframes } from '../../../shared/motion'
import { MAIN_SLOT, ROLE_PATTERNS, normalName } from '../../../shared/text-slots'

/** HTML-escape for text interpolated into a page. */
export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** JSON that is safe to drop inside a <script> block. */
const embed = (value: unknown): string =>
  JSON.stringify(value ?? null)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

/** A sentence as the page's own HTML. */
const h = (text: string): string => escapeHtml(text)

const fill = (template: string, vars: Record<string, string>): string => {
  let out = template
  for (const [key, value] of Object.entries(vars)) out = out.split(`__${key}__`).join(value)
  return out
}

/** A page with its text in the app's language: made once, and again when that changes. */
const inLanguage = (make: () => string): (() => string) => {
  let made: { language: string; html: string } | null = null
  return () => {
    if (made?.language !== appLanguage()) made = { language: appLanguage(), html: make() }
    return made.html
  }
}

/* ------------------------------------------------------------ shared css */

/** The AutoSermon mark (build/brand/mark.svg), drawn in the text colour around it. */
const MARK =
  '<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">' +
  '<path stroke-width="8" d="M10 56 32 9l22 47"/><path stroke-width="4" d="M18 42h4l3-6 4 10 4-14 4 12 3-4h6"/></g></svg>'

/** Every page's tab icon: the app icon, the mark on its dark tile (build/brand/app-icon-dark.svg). */
const ICON = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="#000"/>' +
    '<g fill="none" stroke="#ededed" stroke-linecap="round" stroke-linejoin="round" transform="translate(12.8 12.8) scale(.6)">' +
    '<path stroke-width="8" d="M10 56 32 9l22 47"/><path stroke-width="4" d="M18 42h4l3-6 4 10 4-14 4 12 3-4h6"/></g></svg>'
)}">`

const SHELL_CSS = String.raw`
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{color-scheme:dark;
  --bg:#050505;--surface:#0a0a0a;--line:#262626;--line-soft:#1f1f1f;--line-hi:#3a3a3a;
  --fg:#ededed;--fg2:#a1a1a1;--fg3:#666;--ok:#46a758;--dan:#e5484d;
  --mono:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
html,body{min-height:100%;background:var(--bg);color:var(--fg);
  font:400 13px/1.45 Geist,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  -webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
html:lang(ko){word-break:keep-all;overflow-wrap:break-word}
body{min-height:100dvh;display:flex;flex-direction:column;
  padding:max(28px,env(safe-area-inset-top)) 24px calc(24px + env(safe-area-inset-bottom))}
.wrap{flex:1;width:100%;max-width:460px;margin:0 auto;display:flex;flex-direction:column;gap:24px}
a{color:var(--fg);text-decoration:none}
a:hover{color:#fff}
input,select,button{font-family:inherit}
input::placeholder{color:var(--fg3)}
.head{display:flex;flex-direction:column;gap:6px}
.brand{display:flex;align-items:center;gap:8px}
.mark{display:block;width:18px;height:18px;flex:none;color:var(--fg)}
.brand b{font-weight:600;font-size:16px}
.status{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--fg2)}
.status .em{color:var(--fg)}
.dot{display:block;width:6px;height:6px;border-radius:50%;background:var(--ok);flex:none}
.dot.idle{background:var(--line-hi)}
.list{display:flex;flex-direction:column;gap:8px}
.card{display:flex;align-items:center;gap:14px;padding:16px;
  border:1px solid var(--line);border-radius:12px;background:var(--surface)}
a.card:hover{border-color:var(--line-hi)}
.card.off{opacity:.5}
.tile{width:36px;height:36px;flex:none;border:1px solid var(--line);border-radius:9px;
  display:grid;place-items:center;font-family:var(--mono);font-size:13px;color:var(--fg)}
.card .txt{flex:1;min-width:0}
.card .t{display:block;font-weight:500;font-size:14px}
.card .s{display:block;font-size:12px;color:var(--fg3);margin-top:3px;line-height:1.4}
.card .go{flex:none;color:var(--fg3);font-size:16px}
.panel{display:flex;flex-direction:column;gap:10px;padding:14px;
  border:1px solid var(--line-soft);border-radius:12px}
.lbl{font-size:11px;color:var(--fg3)}
.row{display:flex;gap:6px;flex-wrap:wrap}
.pill{border:1px solid var(--line);border-radius:999px;padding:6px 12px;
  font-family:var(--mono);font-size:12px;color:var(--fg2);background:var(--surface)}
button,.btn{-webkit-appearance:none;appearance:none;border:1px solid var(--line);background:var(--surface);
  color:var(--fg);border-radius:12px;padding:14px 16px;font:500 14px/1 inherit;
  cursor:pointer;touch-action:manipulation;user-select:none;white-space:nowrap}
button:hover,.btn:hover{border-color:var(--line-hi)}
button:active,.btn:active{transform:translateY(1px)}
button[disabled]{opacity:.45}
.primary{background:var(--fg);border-color:var(--fg);color:#000}
.primary:hover{background:#ccc;border-color:#ccc}
input[type=text],input[type=password]{width:100%;background:var(--surface);border:1px solid var(--line);
  color:var(--fg);border-radius:10px;padding:14px 15px;font:400 16px/1 inherit}
.err{color:#fca5a5;font-size:12px;margin-top:10px;line-height:1.4}
.foot{margin-top:auto;padding-top:6px;font-size:11px;color:var(--fg3);line-height:1.5}
.mono{font-family:var(--mono)}
`

/** The Messages tile: a speech bubble, drawn like the other tiles in the text colour. */
const BUBBLE =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H10l-6 4z"/></svg>'

/* ------------------------------------------------------------- landing */

export interface LandingVars {
  version: string
  deviceName: string
  addresses: string[]
  port: number
  /** Whether this computer's plan includes the web display, and what to say when it does not. */
  display: boolean
  displayNote: string
  /** Whether a remote PIN is set; without one the remote stays locked. */
  remote: boolean
  remoteMedia: boolean
  apiEnabled: boolean
}

const LANDING = inLanguage(() => String.raw`<!doctype html><html lang="${pageLanguage()}"><head>
<meta charset="utf-8">${ICON}<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#050505"><title>AutoSermon</title><style>__CSS__</style></head><body>
<div class="wrap">
<div class="head">
<div class="brand">${MARK}<b>AutoSermon</b></div>
<div class="status"><span class="dot"></span>${h(tr('Connected to {computer}')).replace('{computer}', '<span class="em">__DEVICE__</span>')}</div>
</div>
<div class="list">
__DISPLAY__
__REMOTE__
__MESSAGES__
__MEDIA__
</div>
<div class="panel">
<div class="lbl">${h(tr('Addresses'))}</div>
<div class="row">__ADDRESSES__</div>
</div>
__API__
<div class="foot">v__VERSION__</div>
</div></body></html>`)

export const landingPage = (v: LandingVars): string =>
  fill(LANDING(), {
    CSS: SHELL_CSS,
    VERSION: escapeHtml(v.version),
    DEVICE: escapeHtml(v.deviceName),
    DISPLAY: v.display
      ? `<a class="card" href="/display"><span class="tile">&#9635;</span><span class="txt"><span class="t">${h(tr('Audience display'))}</span>` +
        `<span class="s">${h(tr('Full-screen output for a TV or browser'))}</span></span><span class="go">&rsaquo;</span></a>`
      : `<div class="card off"><span class="tile">&#9635;</span><span class="txt"><span class="t">${h(tr('Audience display'))}</span>` +
        `<span class="s">${escapeHtml(v.displayNote)}</span></span></div>`,
    REMOTE: v.remote
      ? `<a class="card" href="/remote"><span class="tile">&#9703;</span><span class="txt"><span class="t">${h(tr('Remote control'))}</span>` +
        `<span class="s">${h(tr('Slides and the timer'))}</span></span><span class="go">&rsaquo;</span></a>`
      : `<div class="card off"><span class="tile">&#9703;</span><span class="txt"><span class="t">${h(tr('Remote control'))}</span>` +
        `<span class="s">${h(tr('Set a remote PIN in Settings → Network'))}</span></span></div>`,
    // Behind the same PIN as the remote, so offered on the same terms.
    MESSAGES: v.remote
      ? `<a class="card" href="/messages"><span class="tile">${BUBBLE}</span><span class="txt"><span class="t">${h(tr('Messages'))}</span>` +
        `<span class="s">${h(tr('Show a message on the screens'))}</span></span><span class="go">&rsaquo;</span></a>`
      : `<div class="card off"><span class="tile">${BUBBLE}</span><span class="txt"><span class="t">${h(tr('Messages'))}</span>` +
        `<span class="s">${h(tr('Set a remote PIN in Settings → Network'))}</span></span></div>`,
    MEDIA: v.remoteMedia
      ? `<a class="card" href="/media"><span class="tile">&#8593;</span><span class="txt"><span class="t">${h(tr('Upload media'))}</span>` +
        `<span class="s">${h(tr('Send photos and videos'))}</span></span><span class="go">&rsaquo;</span></a>`
      : `<div class="card off"><span class="tile">&#8593;</span><span class="txt"><span class="t">${h(tr('Upload media'))}</span>` +
        `<span class="s">${h(tr('Turn on Upload page in Settings → Network'))}</span></span></div>`,
    ADDRESSES:
      v.addresses.length === 0
        ? `<span class="pill">${h(tr('No network connection'))}</span>`
        : v.addresses.map((a) => `<span class="pill">http://${escapeHtml(a)}:${v.port}</span>`).join(''),
    API: v.apiEnabled
      ? `<div class="panel"><div class="lbl">${h(tr('Control API'))}</div><div class="s" style="color:var(--fg2);line-height:1.5">` +
        h(tr('Endpoints are under {path}. Use the token from Settings → Network.')).replace('{path}', '<span class="mono">/api/v1</span>') +
        '</div></div>'
      : ''
  })

/* ------------------------------------------------------------- display */

export interface DisplayVars {
  version: string
  display: Record<string, unknown>
}

/**
 * The browser display's half of shared/visibility.ts: a layer with
 * Visibility conditions shows only while they hold, its text boxes found by
 * name or by what their names say (the app's own words, shared/text-slots.ts).
 */
const VISIBILITY_JS =
  'var ROLES=' + JSON.stringify(ROLE_PATTERNS) + '.map(function(r){return [r[0],new RegExp(r[1])]});' +
  "var MAIN_BOX=" + JSON.stringify(normalName(MAIN_SLOT)) + ";" +
  String.raw`
function nname(s){return String(s==null?'':s).trim().toLowerCase().replace(/[\s_\-.]+/g,' ').trim()}
function roleOf(n){n=nname(n);for(var i=0;i<ROLES.length;i++)if(ROLES[i][1].test(n))return ROLES[i][0];return null}
function boxesNamed(ls,name){
  var texts=ls.filter(function(l){return l&&l.kind==='text'});
  var want=nname(name);
  var exact=texts.filter(function(l){return nname(l.name)===want});
  if(exact.length)return exact;
  var role=roleOf(name);
  if(role){var same=texts.filter(function(l){return roleOf(l.name)===role});if(same.length)return same}
  if(want===MAIN_BOX||role==='text')return texts.filter(function(l){return roleOf(l.name)===null});
  return [];
}
function boxHasText(ls,name){return boxesNamed(ls,name).some(function(l){return l.visible!==false&&String(l.text||'').trim()!==''})}
function conditionsHold(l,ls){
  var w=l&&l.showWhen;if(!w||!w.conditions||!w.conditions.length)return true;
  var r=w.conditions.map(function(c){return c.test==='has-text'?boxHasText(ls,c.box):!boxHasText(ls,c.box)});
  return w.match==='any'?r.some(Boolean):r.every(Boolean);
}
function shownLayers(ls){return ls.some(function(l){return l&&l.showWhen})?ls.filter(function(l){return conditionsHold(l,ls)}):ls}
`

const DISPLAY = inLanguage(() => String.raw`<!doctype html><html lang="${pageLanguage()}"><head>
<meta charset="utf-8">${ICON}<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${h(tr('AutoSermon Display'))}</title><style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;background:#000;overflow:hidden;cursor:none;
  font:600 16px/1.2 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;
  -webkit-font-smoothing:antialiased}
#stage{position:absolute;left:0;top:0;width:1920px;height:1080px;transform-origin:0 0;overflow:hidden;background:#000}
/* A slide's page, whole in the middle of the window and cut to its edges; placed by scale(). */
.pg{position:absolute;overflow:hidden;transform-origin:0 0}
.scene{position:absolute;inset:0;opacity:0;transform:none;transition:opacity 260ms ease,transform 260ms ease}
.bg{position:absolute;inset:0}
.bgv{position:absolute;inset:0;width:100%;height:100%}
/* Scale + Blur and Custom Fit: the media fitted in a frame that clips it,
   over a blurred copy for Scale + Blur. */
.mf{position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden}
.mf>img,.mf>video,.mf>canvas{position:absolute;left:0;top:0;width:100%;height:100%}
.dim{position:absolute;inset:0;background:#000}
.ly{position:absolute;overflow:hidden}
.tx{width:100%;height:100%;display:flex;flex-direction:column;justify-content:center;overflow:hidden;
  text-wrap:balance;overflow-wrap:break-word}
.blink{animation:bl 1s steps(1,end) infinite}
@keyframes bl{50%{opacity:.15}}
.script{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:70px 110px 60px}
.vwrap{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;justify-content:center}
.verses{width:100%;text-align:center;text-wrap:balance;overflow-wrap:break-word;line-height:1.18;
  text-shadow:0 3px 26px rgba(0,0,0,.55)}
.ref{flex:none;margin-top:46px;text-align:center;color:#f0a24b;font-weight:600;font-size:52px;letter-spacing:.015em}
.ref .tr{opacity:.66;font-weight:500;margin-left:.5em}
sup.vn{font-size:.46em;vertical-align:super;opacity:.72;font-weight:500;margin-right:.16em}
span.vni{font-size:.6em;opacity:.72;font-weight:500;margin-right:.22em}
.msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:90px 130px}
.msgt{width:100%;text-align:center;text-wrap:balance;line-height:1.16;overflow-wrap:break-word}
.note{position:absolute;left:100px;right:100px;bottom:96px;background:rgba(2,6,23,.72);border-radius:22px;padding:38px 46px}
.notet{text-align:center;text-wrap:balance;line-height:1.2}
.notek{display:block;text-align:center;font-size:26px;letter-spacing:.16em;text-transform:uppercase;color:#f0a24b;margin-bottom:14px;font-weight:600}
#black{position:absolute;inset:0;background:#000;opacity:0;transition:opacity 200ms ease;pointer-events:none}
/* The media layer, under both crossfade scenes. Kept outside them so a slide
   change does not rebuild it and restart a playing video. */
#medial{position:absolute;inset:0;background-position:center;background-repeat:no-repeat}
#medial video{position:absolute;inset:0;width:100%;height:100%}
#medial .dim{position:absolute;inset:0}
#net{position:fixed;left:18px;bottom:16px;display:flex;align-items:center;gap:8px;opacity:0;transition:opacity .35s ease;
  font:400 12px/1 Geist,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#a1a1a1;pointer-events:none}
#net i{width:6px;height:6px;border-radius:50%;background:#a1a1a1;display:block;animation:bl 1.2s steps(1,end) infinite}
/* Says why the page is black, in the same quiet corner as the connection
   note. A congregation never sees this — the screen is black because the
   output is off — but an operator checking the URL would otherwise have no
   way to tell this apart from a broken page. */
#offair{position:fixed;right:18px;bottom:16px;opacity:0;transition:opacity .35s ease;
  font:400 12px/1 Geist,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#666;pointer-events:none}
/* Props, then messages, over the slide and under the timer. Built one entry at
   a time and never rebuilt for an unrelated change, so a ticker keeps running. */
#propl,#msgl{position:absolute;inset:0;pointer-events:none}
.ov{position:absolute;inset:0}
/* A layer's entrance as its slide appears (shared/entrance.ts): the wrapper turns about the layer's own centre. */
.enter{position:absolute;inset:0}
@keyframes le-fade{from{opacity:0}}
@keyframes le-rise{from{opacity:0;transform:translateY(var(--rise))}}
@keyframes le-zoom{from{opacity:0;transform:scale(var(--zoom))}}
/* A layer's own entrance (shared/motion.ts): the very keyframes the app's screens draw. */
__MOTION__
</style></head><body>
<div id="stage"><div id="medial"></div><div class="scene" id="s0"></div><div class="scene" id="s1"></div><div id="propl"></div><div id="msgl"></div><div id="black"></div></div>
<div id="net"><i></i><span>${h(tr('Reconnecting'))}</span></div>
<div id="offair"><span></span></div>
<script>
(function(){
'use strict';
var CFG=__CFG__;
/* The usual slide, and this window in its units: a screen of its own shape, as each of the app's is. */
var USUAL={width:1920,height:1080},SCREEN=USUAL;
/* What is being drawn is laid out on: the window, or a slide's page while that slide is drawn. */
var W=1920,H=1080;
var stage=document.getElementById('stage');
var scenes=[document.getElementById('s0'),document.getElementById('s1')];
var cur=0;
var black=document.getElementById('black');
var net=document.getElementById('net');
var disp=(CFG&&CFG.display)||{};
var prog=null,lastKey='@',clearTimer=0;
/* This page's clock against the AutoSermon computer's: scrolling text keeps
   that computer's time, so it runs in step with the screens in the room. */
var skew=0;
/* Whether the screen this page mirrors paints a layer (Settings > Outputs > Layers). */
${VISIBILITY_JS}
function layerOn(name){var L=disp&&disp.layers;return !L||L[name]!==false}
/* The mirrored screen's own colour, as #rrggbb, or black. */
function screenBg(){var b=disp&&disp.background;return (typeof b==='string'&&/^#[0-9a-fA-F]{3,8}$/.test(b))?b:'#000'}
function paintScreenBg(){var c=screenBg();stage.style.background=c;document.body.style.background=c;var k=document.getElementById('black');if(k)k.style.background=c}
paintScreenBg();

function sizeIn(v){
  var w=num(v&&v.width,0),h=num(v&&v.height,0);
  return w>0&&h>0?{width:w,height:h}:USUAL;
}
/* Where a page goes in the window (src/shared/sizes.ts placePage): whole and centred, one of the window's own shape filling it. */
function placeCss(p){
  var ax=SCREEN.width/p.width,dn=SCREEN.height/p.height,off=Math.abs(ax/dn-1);
  var k=off<=1e-6?ax:(off<=0.01?Math.max(ax,dn):Math.min(ax,dn));
  return 'left:'+((SCREEN.width-p.width*k)/2)+'px;top:'+((SCREEN.height-p.height*k)/2)+'px;width:'+p.width+'px;height:'+p.height+'px;transform:scale('+k+')';
}
function onPage(p,h){
  return h?'<div class="pg" data-w="'+p.width+'" data-h="'+p.height+'" style="'+placeCss(p)+'">'+h+'</div>':'';
}
function scale(){
  var iw=Math.max(1,window.innerWidth||1920),ih=Math.max(1,window.innerHeight||1080);
  var s=Math.min(iw/USUAL.width,ih/USUAL.height);
  SCREEN={width:iw/s,height:ih/s};
  W=SCREEN.width;H=SCREEN.height;
  stage.style.width=W+'px';
  stage.style.height=H+'px';
  stage.style.transform='scale('+s+')';
  var ps=document.querySelectorAll('.pg');
  for(var i=0;i<ps.length;i++)ps[i].style.cssText=placeCss(sizeIn({width:parseFloat(ps[i].getAttribute('data-w')),height:parseFloat(ps[i].getAttribute('data-h'))}))+
    (ps[i].style.zIndex?';z-index:'+ps[i].style.zIndex:'');
}
window.addEventListener('resize',scale);
window.addEventListener('orientationchange',scale);
scale();

function num(v,d){return (typeof v==='number'&&isFinite(v))?v:d}
function esc(v){
  return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function css(v){return String(v==null?'':v).replace(/[<>;{}"]/g,'')}
/* The app brings its slide fonts with it; this page is opened in whatever
   browser the screen has, which may not have them. Each falls back to the
   nearest face most computers do have, so a slide keeps its character. */
/* Font names here are single-quoted, never double: every style this builds sits
   inside a double-quoted HTML attribute, and a literal " in it ends the
   attribute right there, dropping every rule written after (css() strips "
   from a dynamic value for the same reason; these are the fixed ones). */
var NEAR={'anton':"Impact,Haettenschweiler,'Arial Narrow Bold',sans-serif",
  'playfair display':"Georgia,'Times New Roman',serif",'georgia':'serif','times new roman':'serif',
  'geist mono':'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace','courier new':'monospace'};
function ff(v){
  var n=String(v==null?'':v).replace(/[^0-9A-Za-z ._\-\u00a0-\uffff]/g,'');
  var near=NEAR.hasOwnProperty(n.toLowerCase())?NEAR[n.toLowerCase()]:'';
  return (n?"'"+n+"',":'')+(near||"ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif");
}
/* How media fits its frame: the five modes of src/shared/media-fit.ts, ported
   and pinned to it by the unit tests. Scale + Blur and Custom Fit are
   elements of their own (framed); the other three are one element, or a CSS
   background. A missing fit is Scale to Fill. */
function fitOf(f){return (f==='contain'||f==='blur'||f==='custom')?'contain':(f==='fill'?'fill':'cover')}
function bgSize(f){var o=fitOf(f);return o==='fill'?'100% 100%':o}
function layered(f){return f==='blur'||f==='custom'}
function cropOf(c){
  c=(c&&typeof c==='object')?c:{};
  return {scale:Math.min(10,Math.max(0.1,num(c.scale,1))),x:Math.min(100,Math.max(-100,num(c.x,0))),
    y:Math.min(100,Math.max(-100,num(c.y,0)))};
}
function r4(n){return Math.round(n*10000)/10000}
function cropT(c){var k=cropOf(c);return 'translate('+r4(k.x)+'%, '+r4(k.y)+'%) scale('+r4(k.scale)+')'}
function blurPx(w,h){return Math.max(1,Math.round(Math.max(num(w,0),num(h,0),0)*0.025*10)/10)}
function bdH(w,h){
  w=num(w,0);h=num(h,0);
  if(w<=0||h<=0)return 36;
  return Math.min(256,Math.max(1,Math.round(64*h/w)));
}
function media1(kind,u,style,va){
  return kind==='video'?('<video src="'+esc(u)+'"'+(va||'')+' style="'+style+'"></video>'):
    ('<img src="'+esc(u)+'" alt="" style="'+style+'">');
}
/* A picture or a video in Scale + Blur or Custom Fit, filling the positioned
   box it goes in, w by h stage pixels. A video's blurred copy is a small
   canvas painted from the one playing (startBlurs), never a second decode. */
function framed(kind,u,fit,crop,w,h,va){
  if(fit==='custom')return '<div class="mf" data-media-fit="custom">'+media1(kind,u,'object-fit:contain;transform:'+cropT(crop),va)+'</div>';
  var bd='filter:blur('+blurPx(w,h)+'px);transform:scale(1.12)';
  var back=kind==='video'?('<canvas data-media-backdrop width="64" height="'+bdH(w,h)+'" style="'+bd+'"></canvas>'):
    ('<img data-media-backdrop src="'+esc(u)+'" alt="" style="object-fit:cover;'+bd+'">');
  return '<div class="mf" data-media-fit="blur">'+back+media1(kind,u,'object-fit:contain',va)+'</div>';
}
/* Paints each video's blurred backdrop from the video beside it: every new
   frame while it plays (requestVideoFrameCallback, else
   requestAnimationFrame), the frame it stops on when it pauses or ends, and
   nothing once the page has let it go. */
function startBlurs(root){
  if(!root||!root.querySelectorAll)return;
  var cs=root.querySelectorAll('canvas[data-media-backdrop]');
  for(var i=0;i<cs.length;i++)startBlur(cs[i]);
}
function startBlur(cv){
  if(cv.getAttribute('data-on'))return;
  cv.setAttribute('data-on','1');
  var v=cv.nextElementSibling;
  if(!v||v.tagName!=='VIDEO')return;
  var ctx=null;
  try{ctx=cv.getContext('2d',{alpha:false})}catch(e){ctx=null}
  if(!ctx)return;
  var hd=null,byFrame=false;
  function gone(){return !document.documentElement.contains(cv)}
  function draw(){
    if(v.readyState<2||!v.videoWidth||!v.videoHeight)return;
    var vw=v.videoWidth,vh=v.videoHeight,cw=cv.width,ch=cv.height;
    var s=Math.max(cw/vw,ch/vh),sw=Math.min(vw,cw/s),sh=Math.min(vh,ch/s);
    try{ctx.drawImage(v,(vw-sw)/2,(vh-sh)/2,sw,sh,0,0,cw,ch)}catch(e){}
  }
  function stop(){
    if(hd===null)return;
    if(byFrame){if(v.cancelVideoFrameCallback)v.cancelVideoFrameCallback(hd)}else window.cancelAnimationFrame(hd);
    hd=null;
  }
  function off(){
    stop();
    v.removeEventListener('loadeddata',draw);v.removeEventListener('seeked',draw);
    v.removeEventListener('playing',go);v.removeEventListener('pause',halt);v.removeEventListener('ended',halt);
  }
  function tick(){hd=null;if(gone()){off();return}draw();go()}
  function go(){
    if(hd!==null||v.paused||v.ended)return;
    if(gone()){off();return}
    if(typeof v.requestVideoFrameCallback==='function'){byFrame=true;hd=v.requestVideoFrameCallback(tick)}
    else{byFrame=false;hd=window.requestAnimationFrame(tick)}
  }
  function halt(){stop();if(gone())off();else draw()}
  v.addEventListener('loadeddata',draw);v.addEventListener('seeked',draw);
  v.addEventListener('playing',go);v.addEventListener('pause',halt);v.addEventListener('ended',halt);
  draw();go();
}
function asset(id){return '/asset/'+encodeURIComponent(String(id))}
function src(l){
  var u=l&&l.url;
  if(typeof u==='string'&&/^https?:\/\//i.test(u))return u;
  return l&&l.assetId?asset(l.assetId):'';
}

/* -------------------------------------------------- style serialisation */

function box(l){
  var r=(l&&l.rect)||{};
  return 'left:'+num(r.x,0)+'px;top:'+num(r.y,0)+'px;width:'+num(r.w,W)+'px;height:'+num(r.h,H)+'px;'+
    'opacity:'+num(l.opacity,1)+';transform:rotate('+num(l.rotation,0)+'deg);';
}
function bgCss(b){
  if(!b)return 'background:#000';
  /* No fill, so the media layer underneath shows through. Two spellings
     reach here: a theme writes {type:'none'}, and a slide has always written
     {type:'solid',value:'transparent'}. Both mean the same thing. */
  if(b.type==='none'||b.value==='transparent')return '';
  /* Scale + Blur and Custom Fit are drawn inside the box by framed(); see slideHtml and applyMedia. */
  if(b.type==='image'&&b.assetId)
    return layered(b.fit)?'background:#000':
      'background-image:url('+asset(b.assetId)+');background-size:'+bgSize(b.fit)+';background-position:center;background-repeat:no-repeat;background-color:#000';
  if(b.type==='video')return 'background:#000';
  return 'background:'+(css(b.value)||'#000');
}
var VA={top:'flex-start',middle:'center',bottom:'flex-end'};
var AL={left:1,center:1,right:1,justify:1};
var TT={none:1,uppercase:1,lowercase:1,capitalize:1};
/* colour with its alpha multiplied by factor (0-1); mirrors shared/box-fill.ts
   so a box's fill reads the same here as in the app's own output windows. */
function fillAlpha(colour,factor){
  var f=Math.min(1,Math.max(0,factor)),v=String(colour).trim(),m;
  if((m=v.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i))){
    var h=m[1];
    if(h.length<=4)h=h.split('').map(function(c){return c+c}).join('');
    var r=parseInt(h.slice(0,2),16),g=parseInt(h.slice(2,4),16),b=parseInt(h.slice(4,6),16);
    var a=h.length===8?parseInt(h.slice(6,8),16)/255:1;
    return 'rgba('+r+','+g+','+b+','+(a*f)+')';
  }
  if((m=v.match(/^rgba?\(([^)]*)\)$/i))){
    var p=m[1].split(/[\s,/]+/).filter(Boolean);
    if(p.length>=3)return 'rgba('+p[0]+','+p[1]+','+p[2]+','+(p.length>=4?Number(p[3])*f:f)+')';
  }
  if((m=v.match(/^hsla?\(([^)]*)\)$/i))){
    var q=m[1].split(/[\s,/]+/).filter(Boolean);
    if(q.length>=3)return 'hsla('+q[0]+','+q[1]+','+q[2]+','+(q.length>=4?Number(q[3])*f:f)+')';
  }
  if(/^transparent$/i.test(v))return 'transparent';
  return 'color-mix(in srgb, '+v+' '+(f*100)+'%, transparent)';
}
/* A text box's fill at its Box opacity — the fill's alpha, not the whole
   box's, so the words themselves are never faded by it. */
function boxFillCss(st){
  if(!st.boxBackground)return '';
  var op=Math.min(1,Math.max(0,num(st.boxOpacity,100)/100));
  return op>=1?css(st.boxBackground):fillAlpha(css(st.boxBackground),op);
}
function tCss(st){
  st=st||{};
  var o='justify-content:'+(VA[st.verticalAlign]||'center')+';';
  o+='font-family:'+ff(st.fontFamily)+';font-weight:'+num(st.fontWeight,600)+';';
  if(st.italic)o+='font-style:italic;';
  var d=[];
  if(st.underline)d.push('underline');
  if(st.strikethrough)d.push('line-through');
  if(d.length)o+='text-decoration:'+d.join(' ')+';';
  o+='color:'+(css(st.color)||'#fff')+';';
  o+='text-align:'+(AL[st.align]?st.align:'center')+';';
  o+='line-height:'+num(st.lineHeight,1.2)+';';
  o+='letter-spacing:'+num(st.letterSpacing,0)+'em;';
  o+='text-transform:'+(TT[st.textTransform]?st.textTransform:'none')+';';
  o+='padding:'+Math.max(0,num(st.padding,0))+'px;';
  if(st.boxBackground)o+='background:'+boxFillCss(st)+';';
  if(st.boxBackground&&num(st.boxRadius,0)>0)o+='border-radius:'+num(st.boxRadius,0)+'px;';
  if(st.stroke&&num(st.stroke.width,0)>0)
    o+='-webkit-text-stroke:'+num(st.stroke.width,0)+'px '+(css(st.stroke.color)||'#000')+';';
  if(st.shadow)
    o+='text-shadow:'+num(st.shadow.x,0)+'px '+num(st.shadow.y,0)+'px '+num(st.shadow.blur,0)+'px '+(css(st.shadow.color)||'rgba(0,0,0,.6)')+';';
  return o;
}
function rxEsc(s){return String(s).replace(/[^0-9A-Za-z_ ]/g,function(c){return '\\'+c})}
function marked(line,l){
  var hs=[],i,raw=(l&&l.highlights)||[];
  for(i=0;i<raw.length;i++){if(raw[i]&&String(raw[i]).trim())hs.push(String(raw[i]))}
  if(!hs.length)return esc(line);
  hs.sort(function(a,b){return b.length-a.length});
  var parts=[];
  for(i=0;i<hs.length;i++)parts.push(rxEsc(hs[i]));
  var rx=new RegExp('('+parts.join('|')+')','g');
  var col=css((l.style&&l.style.highlightColor)||'#f0a24b')||'#f0a24b';
  var out='',last=0,m;
  while((m=rx.exec(line))!==null){
    if(!m[0].length){rx.lastIndex++;continue}
    out+=esc(line.slice(last,m.index))+'<i style="font-style:inherit;color:'+col+'">'+esc(m[0])+'</i>';
    last=m.index+m[0].length;
  }
  return out+esc(line.slice(last));
}
function textBody(l){
  var lines=String(l.text==null?'':l.text).split('\n');
  var st=l.style||{},i,out;
  if(st.list==='bullet'||st.list==='number'){
    var tag=st.list==='bullet'?'ul':'ol';
    out='<'+tag+' style="margin:0;padding-left:1.3em;text-align:left">';
    for(i=0;i<lines.length;i++)out+='<li>'+marked(lines[i],l)+'</li>';
    return out+'</'+tag+'>';
  }
  out='';
  for(i=0;i<lines.length;i++)out+=(i?'<br>':'')+marked(lines[i],l);
  return out;
}

/* --------------------------------------------------------- layer render */

/* How large things are drawn on the page, against the usual one: as much as fits both ways (src/shared/sizes.ts). */
function pageUnit(){return Math.min(W/USUAL.width,H/USUAL.height)}
function fitMeta(st){
  var fs=st&&st.fontSize;
  var mode=(st&&st.autofit)||'shrink';
  if(fs==null)return {fit:true,max:(mode==='off'?96:260)*pageUnit(),start:96*pageUnit()};
  if(mode==='off')return {fit:false,max:fs,start:fs};
  return {fit:true,max:mode==='both'?Math.max(fs,fs*2.2):fs,start:fs};
}
/* ------------------------------------------------- message fill-ins */

/* The same fill-ins as src/shared/messages.ts: {Name} typed before showing,
   {Timer}, {Timer: Name} and {Clock} live, kept current by paintTimer below. */
var TOKRX=/\{(timer\s*:\s*[^{}\s][^{}]{0,59}|[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]{0,31})\}/giu;
var OWNRX=/^timer\s*:\s*(.+)$/i;
function fieldVal(values,name){
  values=values||{};
  if(typeof values[name]==='string')return values[name];
  var k=name.toLowerCase(),key;
  for(key in values){
    if(Object.prototype.hasOwnProperty.call(values,key)&&key.toLowerCase()===k&&typeof values[key]==='string')return values[key];
  }
  return '';
}
function tfmt(sec){
  var neg=sec<0,s=Math.abs(Math.trunc(isFinite(sec)?sec:0));
  var body=s>=3600?(Math.floor(s/3600)+':'+p2(Math.floor(s/60)%60)+':'+p2(s%60)):(Math.floor(s/60)+':'+p2(s%60));
  return (neg?'-':'')+body;
}
function clockNow(){return new Date().toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}
function tokenNow(key,name){
  if(key==='clock')return clockNow();
  var s=ownNow(name?ownNamed(name):SESSION);return s===null?'':tfmt(s);
}
function msgBody(text,values,reserve){
  text=String(text==null?'':text);
  var out='',last=0,m;
  TOKRX.lastIndex=0;
  while((m=TOKRX.exec(text))!==null){
    out+=esc(text.slice(last,m.index));
    var name=m[1].trim(),key=name.toLowerCase(),named=OWNRX.exec(name);
    named=named?named[1]:'';
    if(named)key='timer';
    if(key==='timer'||key==='clock'){
      /* In scrolling text a live value keeps a fixed width, so the loop does
         not change length every time the timer ticks. */
      out+='<span class="tok" data-tok="'+key+'"'+(named?' data-own="'+esc(named)+'"':'')+' style="'+
        (reserve?('display:inline-block;min-width:'+(key==='timer'?6:8)+'ch;text-align:center;'):'')+
        'font-variant-numeric:tabular-nums">'+esc(tokenNow(key,named))+'</span>';
    }else out+=esc(fieldVal(values,name));
    last=m.index+m[0].length;
  }
  return out+esc(text.slice(last));
}

/* ---------------------------------------------------- scrolling text */

/* A port of scrollPlan / scrollTimings in src/shared/props.ts, pinned to the
   same numbers by the unit tests. Canvas units are this stage's pixels. */
function sideways(sc){return sc.direction==='left'||sc.direction==='right'}
function joinLines(t,sc){
  t=String(t==null?'':t);
  if(!sideways(sc))return t;
  if(!sc.joinLines)return t.replace(/[ \t]*\r?\n[ \t]*/g,' ');
  var ls=t.split(/\r?\n/),out=[],i;
  for(i=0;i<ls.length;i++){var x=ls[i].trim();if(x)out.push(x)}
  var sep=String(sc.separator==null?'':sc.separator).trim();
  return out.join(sep?(' '+sep+' '):'   ');
}
function scrollPlan(sc,box,content){
  var axis=sideways(sc)?'x':'y';
  var sign=(sc.direction==='left'||sc.direction==='up')?-1:1;
  var v=Math.min(800,Math.max(1,num(sc.speed,120)));
  box=Math.max(1,num(box,1));content=Math.max(1,num(content,1));
  var gap=Math.min(2000,Math.max(0,num(sc.gap,0)));
  if(sc.repeat){
    var unit=content+gap;
    return {axis:axis,copies:Math.ceil(box/unit)+2,
      entrance:sc.start==='auto'?{from:-sign*box,to:0,seconds:box/v}:null,
      loop:{from:0,to:sign*unit,seconds:unit/v},lead:0};
  }
  return {axis:axis,copies:1,entrance:null,
    loop:{from:-sign*box,to:sign*content,seconds:(box+content)/v},
    lead:sc.start==='visible'?box/v:0};
}
function secs(n){return (Math.round(n*10000)/10000)+'s'}
function mv(axis,v){var p=(Math.round(v*1000)/1000)+'px';return axis==='x'?'translate3d('+p+',0,0)':'translate3d(0,'+p+',0)'}
function frames(axis,from,to){
  var name=('asScroll'+axis+'_'+from.toFixed(2)+'_'+to.toFixed(2)).replace(/-/g,'m').replace(/\./g,'p');
  return {name:name,css:'@keyframes '+name+'{from{transform:'+mv(axis,from)+'}to{transform:'+mv(axis,to)+'}}'};
}
function feather(sc){
  var a=Math.min(50,Math.max(0,num(sc.featherStart,0))),b=Math.min(50,Math.max(0,num(sc.featherEnd,0)));
  if(a<=0&&b<=0)return '';
  var g='linear-gradient('+(sideways(sc)?'to right':'to bottom')+',transparent 0%,#000 '+a+'%,#000 '+(100-b)+'%,transparent 100%)';
  return '-webkit-mask-image:'+g+';mask-image:'+g+';';
}
/* The box, and one copy of the words off-stage to measure; startScroll lays
   the moving copies out once they can be measured. */
function scrollHtml(l,sc,fill,b){
  var st=l.style||{},x=sideways(sc),r=l.rect||{};
  var pad=Math.max(0,num(st.padding,0));
  var fs=st.fontSize!=null?num(st.fontSize,48):
    (x?Math.max(8,((num(r.h,100)-2*pad)/Math.max(0.5,num(st.lineHeight,1.2)))*0.9):Math.round(81*pageUnit()));
  var words=joinLines(fill?fill.text:l.text,sc);
  var body=fill?msgBody(words,fill.values,true):marked(words,l);
  var ms=x?'position:absolute;left:0;top:0;width:max-content;white-space:pre;visibility:hidden':
    ('position:absolute;left:'+pad+'px;right:'+pad+'px;top:0;white-space:pre-wrap;overflow-wrap:anywhere;text-align:'+
    (AL[st.align]?st.align:'center')+';visibility:hidden');
  return '<div class="ly" style="'+b+'"><div class="scr" data-sc="'+esc(JSON.stringify(sc))+'" data-box="'+
    (x?num(r.w,W):num(r.h,H))+'" data-pad="'+pad+'" data-va="'+esc(st.verticalAlign||'middle')+
    '" data-align="'+esc(st.align||'center')+'" style="'+tCss(st)+
    'padding:0;position:relative;overflow:hidden;width:100%;height:100%;font-size:'+fs+'px">'+
    '<div class="scr-m" style="'+ms+'">'+body+'</div><div class="scr-v" style="position:absolute;inset:0;overflow:hidden;'+
    feather(sc)+'"></div></div></div>';
}
var VAF={top:'flex-start',middle:'center',bottom:'flex-end'};
/* Lays out and starts every scrolling box under root, on the clock given
   (wall-clock ms it went up), or still when there is none. */
function startScrolls(root,clock){
  var ns=root.querySelectorAll('.scr');
  for(var i=0;i<ns.length;i++)startScroll(ns[i],clock);
}
function startScroll(el,clock){
  var sc;
  try{sc=JSON.parse(el.getAttribute('data-sc'))}catch(e){return}
  var m=el.querySelector('.scr-m'),v=el.querySelector('.scr-v');
  if(!sc||!m||!v)return;
  var x=sideways(sc),rev=(sc.direction==='right'||sc.direction==='down');
  setWords(el);
  var pad=num(parseFloat(el.getAttribute('data-pad')),0);
  var content=x?m.offsetWidth:m.offsetHeight;
  if(!(content>0)){v.innerHTML='';return}
  var plan=scrollPlan(sc,parseFloat(el.getAttribute('data-box')),content);
  var gap=Math.max(0,num(sc.gap,0));
  var copy=x?('flex:none;width:'+content+'px;white-space:pre'):
    ('flex:none;height:'+content+'px;white-space:pre-wrap;overflow-wrap:anywhere;text-align:'+css(el.getAttribute('data-align')||'center'));
  var track=x?('position:absolute;top:'+pad+'px;bottom:'+pad+'px;'+(rev?'right':'left')+':0;display:flex;flex-direction:'+
      (rev?'row-reverse':'row')+';align-items:'+(VAF[el.getAttribute('data-va')]||'center')+';gap:'+gap+'px'):
    ('position:absolute;left:'+pad+'px;right:'+pad+'px;'+(rev?'bottom':'top')+':0;display:flex;flex-direction:'+
      (rev?'column-reverse':'column')+';gap:'+gap+'px');
  var copies='',k;
  for(k=0;k<plan.copies;k++)copies+='<div style="'+copy+'">'+m.innerHTML+'</div>';
  if(typeof clock!=='number'||!isFinite(clock)){v.innerHTML='<div class="scr-t" style="'+track+'">'+copies+'</div>';return}
  var e=Math.max(0,(Date.now()+skew-clock)/1000);
  var loop=frames(plan.axis,plan.loop.from,plan.loop.to);
  var ent=plan.entrance?frames(plan.axis,plan.entrance.from,plan.entrance.to):null;
  var ld=(plan.entrance?plan.entrance.seconds:0)-e-plan.lead;
  v.innerHTML='<style>'+loop.css+(ent?ent.css:'')+'</style><div class="scr-e" style="position:absolute;inset:0;'+
    (ent?('animation:'+ent.name+' '+secs(plan.entrance.seconds)+' linear '+secs(-e)+' 1 both'):'')+
    '"><div class="scr-t" style="'+track+';will-change:transform;animation:'+loop.name+' '+secs(plan.loop.seconds)+
    ' linear '+secs(ld)+' infinite both">'+copies+'</div></div>';
}

/* A layer's own entrance (shared/motion.ts), by the app's numbers (CFG.motion):
   each step in a box of its own, nested, the first outermost, as the app's
   screens draw them; its words come in whole here. Then its loop, if it has one. */
var EDGE=['left','right','top','bottom'],ALLS=EDGE.concat(['center','top-left','top-right','bottom-left','bottom-right']);
var SIDES={slide:EDGE.concat(['top-left','top-right','bottom-left','bottom-right']),wipe:ALLS,grow:ALLS,zoom:ALLS,scale:ALLS,pop:ALLS,turn:ALLS};
var ABOUT={zoom:1,scale:1,pop:1,turn:1};
var ORIGIN={left:'left center',right:'right center',top:'center top',bottom:'center bottom',center:'center','top-left':'left top','top-right':'right top','bottom-left':'left bottom','bottom-right':'right bottom'};
function moSide(st){
  var ok=SIDES[st.effect];
  if(!ok)return 'left';
  if(ok.indexOf(st.side)>=0)return st.side;
  return ABOUT[st.effect]?'center':(st.effect==='slide'?'bottom':'left');
}
function moName(st){
  var side=moSide(st);
  if(st.effect==='slide')return 'mo-'+(typeof st.distance==='number'?'move':'slide')+'-'+side;
  if(st.effect==='wipe')return 'mo-'+(st.soft===true&&EDGE.indexOf(side)>=0?'soft':'wipe')+'-'+side;
  if(st.effect==='grow')return (side==='top'||side==='bottom')?'mo-grow-y':(side.indexOf('-')>0?'mo-grow-xy':'mo-grow-x');
  return 'mo-'+st.effect;
}
function moEase(st){
  var m=CFG.motion,c=st.curve;
  if(st.ease==='custom'&&c&&c.length===4)return 'cubic-bezier('+c.join(',')+')';
  return m.ease[st.ease]||m.ease.smooth;
}
function moTrail(st){return st.effect==='wipe'&&num(st.trail,0)>0&&moSide(st)!=='center'?num(st.trail,0):0;}
function moVars(st){
  var m=CFG.motion,v='';
  if(st.effect==='rise'||st.effect==='drop')v+='--mo-travel:'+(typeof st.distance==='number'?st.distance:m.travel)+'px;';
  if(st.effect==='slide'&&typeof st.distance==='number')v+='--mo-dist:'+st.distance+'px;';
  if(st.effect==='blur')v+='--mo-blur:'+m.blur+'px;';
  if(m.size[st.effect]!==undefined)v+='--mo-size:'+(typeof st.size==='number'?st.size:m.size[st.effect])+';';
  if(st.effect==='turn')v+='--mo-angle:'+(typeof st.angle==='number'?st.angle:m.turn)+'deg;';
  return v;
}
function moAnim(st,name,extra){
  return name+' '+Math.max(1,Math.round(num(st.duration,600)))+'ms '+moEase(st)+' '+Math.round(num(st.delay,0)+(extra||0))+'ms 1 normal both';
}
function moSteps(raw){
  var list=Array.isArray(raw)?raw:(raw&&raw.effect?[raw]:[]),out=[];
  for(var i=0;i<list.length;i++)if(list[i]&&list[i].effect)out.push(list[i]);
  return out;
}
/* A layer with an entrance comes in as the app's screens bring it in: after the
   ones under it, by the same numbers (CFG.entrance). */
function layer(l,fill,order){
  var h=layerBody(l,fill),e=CFG.entrance,mo=l&&l.motion,steps=moSteps(mo&&mo['in']),loop=mo&&mo.loop;
  if(h&&mo&&(steps.length||(loop&&loop.effect))){
    var r=l.rect||{},x=num(r.x,0),y=num(r.y,0),w=num(r.w,W),ht=num(r.h,H),span=0,clip=false,i;
    /* The box is where the layer is, so a slide or a wipe moves and cuts by its own size. */
    var body='<div style="position:absolute;left:'+(-x)+'px;top:'+(-y)+'px;width:'+W+'px;height:'+H+'px">'+h+'</div>',out=body;
    var full='position:absolute;left:0;top:0;width:100%;height:100%;';
    for(i=0;i<steps.length;i++){
      var st=steps[i],t=moTrail(st);
      span=Math.max(span,num(st.delay,0)+num(st.duration,600)+t);
      if(st.clip===true)clip=true;
    }
    if(loop&&loop.effect){
      var la='mo-loop-'+loop.effect+' '+Math.max(200,num(loop.period,3000))+'ms '+(loop.effect==='spin'||loop.effect==='shine'?'linear':'ease-in-out')+' '+Math.round(span)+'ms infinite both';
      /* A shine is a bright copy of the layer seen through a moving band; a video, a camera or a page is not drawn twice. */
      if(loop.effect==='shine'){
        if(!/^(video|videoInput|html)$/.test(l.kind))out+='<div style="'+full+'pointer-events:none;filter:brightness(1.9) saturate(1.1);-webkit-mask-image:'+CFG.motion.shine+';mask-image:'+CFG.motion.shine+
          ';-webkit-mask-size:300% 100%;mask-size:300% 100%;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;animation:'+la+'">'+body+'</div>';
      }else out='<div style="'+full+'--mo-float:'+CFG.motion.float+'px;animation:'+la+'">'+out+'</div>';
    }
    for(i=steps.length-1;i>=0;i--){
      var s2=steps[i],tr=moTrail(s2),o=(s2.effect==='grow'||ABOUT[s2.effect])?ORIGIN[moSide(s2)]:'center';
      if(tr)out='<div style="'+full+'animation:'+moAnim(s2,'mo-tail-'+moSide(s2),tr)+'">'+out+'</div>';
      out='<div style="'+full+'transform-origin:'+o+';'+moVars(s2)+'animation:'+moAnim(s2,moName(s2),0)+'">'+out+'</div>';
    }
    return '<div style="position:absolute;left:'+x+'px;top:'+y+'px;width:'+w+'px;height:'+ht+'px;'+(clip?'overflow:hidden;':'')+'">'+out+'</div>';
  }
  if(l&&l.motion)return h;
  if(!h||!e||!l.entrance||!/^(fade|rise|zoom)$/.test(l.entrance))return h;
  var r=l.rect||{},cx=num(r.x,0)+num(r.w,W)/2,cy=num(r.y,0)+num(r.h,H)/2;
  return '<div class="enter" style="transform-origin:'+cx+'px '+cy+'px;--rise:'+e.rise+'px;--zoom:'+e.zoomFrom+
    ';animation:le-'+l.entrance+' '+e.ms+'ms '+e.easing+' '+(num(order,0)*e.stagger)+'ms both">'+h+'</div>';
}
/* A drop shadow that follows the layer's outline, as the app's screens draw it. */
function shadowCss(l){
  var d=l&&l.shadow;
  if(!d)return '';
  return 'filter:drop-shadow('+num(d.x,0)+'px '+num(d.y,0)+'px '+Math.max(0,num(d.blur,0))+'px '+(css(d.color)||'rgba(0,0,0,.5)')+');';
}
/* A border over a picture, video or camera, inside its box. */
function frameStroke(st,r){
  if(!st||num(st.width,0)<=0)return '';
  return '<div style="position:absolute;inset:0;border:'+num(st.width,0)+'px solid '+(css(st.color)||'#fff')+';border-radius:'+r+'px"></div>';
}
function layerBody(l,fill){
  if(!l||l.visible===false)return '';
  var b=box(l)+shadowCss(l),h='';
  if(l.kind==='text'){
    var here=fill&&fill.layerId===l.id?fill:null;
    if(l.scroll&&l.scroll.enabled)return scrollHtml(l,l.scroll,here,b);
    var m=fitMeta(l.style);
    return '<div class="ly" style="'+b+'"><div class="tx'+(m.fit?' fitme':'')+'" data-max="'+m.max+
      '" style="'+tCss(l.style)+'font-size:'+m.start+'px">'+(here?msgBody(here.text,here.values,false):textBody(l))+'</div></div>';
  }
  if(l.kind==='timer'){
    var mt=fitMeta(l.style);
    return '<div class="ly" style="'+b+'"><div class="tx timerly" data-fmt="'+(l.format==='hms'||l.format==='s'?l.format:'ms')+
      (l.timerId?'" data-own="'+esc(l.timerId):'')+(l.pulse?'" data-pulse="1':'')+(mt.fit?'" data-max="'+mt.max:'')+
      '" data-hide="'+(l.hideWhenInactive?'1':'0')+'" data-end="'+(l.onEnd==='hide'?'hide':'zero')+
      '" data-over="'+(l.onOverrun==='blink'?'blink':'color')+'" style="'+tCss(l.style)+
      'font-variant-numeric:tabular-nums;white-space:nowrap;font-size:'+mt.start+'px">--:--</div></div>';
  }
  if(l.kind==='qr'){
    if(!l.text)return '';
    var q='/qr.svg?t='+encodeURIComponent(String(l.text))+'&c='+encodeURIComponent(String(l.color||'#000'))+
      (l.background?'&b='+encodeURIComponent(String(l.background)):'')+'&m='+Math.max(0,Math.min(8,num(l.margin,1)));
    return '<div class="ly" style="'+b+'"><img src="'+esc(q)+'" alt="" style="width:100%;height:100%;object-fit:contain"></div>';
  }
  if(l.kind==='shape'){
    var s='background:'+(css(l.fill)||'#ffffff')+';';
    if(l.stroke&&num(l.stroke.width,0)>0&&l.shape!=='parallelogram')s+='border:'+num(l.stroke.width,0)+'px solid '+(css(l.stroke.color)||'#000')+';';
    if(l.shape==='parallelogram'){
      var pr=l.rect||{},pw=Math.max(1,num(pr.w,W)),ph=Math.max(1,num(pr.h,H)),lean=Math.min(ph*0.45,pw*0.3)/pw*100;
      s+='clip-path:polygon('+lean+'% 0,100% 0,'+(100-lean)+'% 100%,0 100%);';
    }
    else if(l.shape==='circle'||l.shape==='ellipse')s+='border-radius:50%;';
    else if(l.shape==='triangle')s+='clip-path:polygon(50% 0,100% 100%,0 100%);';
    else if(l.shape==='star')s+='clip-path:polygon(50% 0,61% 35%,98% 35%,68% 57%,79% 91%,50% 70%,21% 91%,32% 57%,2% 35%,39% 35%);';
    else if(l.shape==='arrow')s+='clip-path:polygon(0 30%,62% 30%,62% 4%,100% 50%,62% 96%,62% 70%,0 70%);';
    else s+='border-radius:'+Math.max(0,num(l.radius,l.shape==='rounded'?28:0))+'px;';
    return '<div class="ly" style="'+b+s+'"></div>';
  }
  if(l.kind==='icon'){
    var r=(l.rect)||{};
    return '<div class="ly" style="'+b+'display:flex;align-items:center;justify-content:center;color:'+(css(l.color)||'#fff')+
      ';font-size:'+Math.round(num(r.h,120)*0.78)+'px">'+esc(l.glyph||'')+'</div>';
  }
  if(l.kind==='image'){
    var u=src(l);
    if(!u)return '';
    var ir=l.rect||{};
    var irr=Math.max(0,num(l.radius,0));
    if(layered(l.fit))
      return '<div class="ly" style="'+b+'border-radius:'+irr+'px">'+
        framed('image',u,l.fit,l.crop,num(ir.w,W),num(ir.h,H),'')+frameStroke(l.stroke,irr)+'</div>';
    return '<div class="ly" style="'+b+'border-radius:'+irr+'px"><img src="'+esc(u)+
      '" alt="" style="width:100%;height:100%;object-fit:'+fitOf(l.fit)+'">'+frameStroke(l.stroke,irr)+'</div>';
  }
  if(l.kind==='video'){
    var vu=src(l);
    if(!vu)return '';
    var vr=l.rect||{};
    var lva=(l.autoplay===false?'':' autoplay')+(l.loop?' loop':'')+(l.muted===false?'':' muted')+' playsinline';
    if(layered(l.fit))
      return '<div class="ly" style="'+b+'border-radius:'+Math.max(0,num(l.radius,0))+'px">'+
        framed('video',vu,l.fit,l.crop,num(vr.w,W),num(vr.h,H),lva)+'</div>';
    return '<div class="ly" style="'+b+'border-radius:'+Math.max(0,num(l.radius,0))+'px"><video src="'+esc(vu)+
      '" style="width:100%;height:100%;object-fit:'+fitOf(l.fit)+'"'+lva+'></video></div>';
  }
  if(l.kind==='html'){
    /* A page given another size draws its HTML larger or smaller, not in more room (HtmlLayer.zoom). */
    var hz=num(l.zoom,1),hr=l.rect||{};
    if(!(hz>0))hz=1;
    h='<div class="ly" style="'+b+'">'+(hz===1?'':'<div style="width:'+(num(hr.w,W)/hz)+'px;height:'+(num(hr.h,H)/hz)+'px;transform:scale('+hz+');transform-origin:0 0">');
    if(l.css)h+='<style>'+String(l.css).split('</').join('')+'</style>';
    return h+String(l.html==null?'':l.html)+(hz===1?'':'</div>')+'</div>';
  }
  return '';
}
/* What make() draws, laid out on a page of another size; the one it was on after. */
function laidOn(p,make){
  var w=W,ht=H;
  W=p.width;H=p.height;
  try{return make()}finally{W=w;H=ht}
}
function slideHtml(s,fill){
  if(!s)return '';
  var p=sizeIn(s.size);
  return onPage(p,pageHtml(s,fill));
}
/* A slide's background and layers, in its own page's units. */
function pageHtml(s,fill){
  return laidOn(sizeIn(s.size),function(){
    var h=bgHtml(s.background||{});
    var ls=shownLayers(s.layers||[]);
    for(var i=0;i<ls.length;i++)h+=inBox(ls[i],fill,i);
    return h;
  });
}
/* A slide's own layer set in its screen's theme's slide box (shared/slide-box.ts):
   drawn on a page of the slide's size, scaled into the box, cut to it and its rounded corners. */
function inBox(l,fill,i){
  var f=l&&l.inBox;
  if(!f)return layer(l,fill,i);
  var p=sizeIn(f.page);
  var h=laidOn(p,function(){return layer(l,fill,i)});
  if(!h)return '';
  var r=f.rect||{},x=num(r.x,0),y=num(r.y,0);
  return '<div style="position:absolute;left:'+x+'px;top:'+y+'px;width:'+num(r.w,W)+'px;height:'+num(r.h,H)+'px;overflow:hidden;border-radius:'+Math.max(0,num(f.radius,0))+'px">'+
    '<div style="position:absolute;left:'+(num(f.x,0)-x)+'px;top:'+(num(f.y,0)-y)+'px;width:'+p.width+'px;height:'+p.height+'px;transform:scale('+num(f.scale,1)+');transform-origin:0 0">'+h+'</div></div>';
}
/* A slide's or a look's background: its fill, picture or video, and its dim. */
function bgHtml(bg){
  /* A picture in Scale + Blur or Custom Fit is drawn inside the background's box; bgCss leaves it black. */
  var inner=(bg.type==='image'&&bg.assetId&&bg.value!=='transparent'&&layered(bg.fit))?
    framed('image',asset(bg.assetId),bg.fit,bg.crop,W,H,''):'';
  var h='<div class="bg" style="'+bgCss(bg)+'">'+inner+'</div>';
  if(bg.type==='video'&&bg.assetId){
    var bva=(bg.autoplay===false?'':' autoplay')+(bg.loop===false?'':' loop')+' muted playsinline';
    h+=layered(bg.fit)?('<div class="bg">'+framed('video',asset(bg.assetId),bg.fit,bg.crop,W,H,bva)+'</div>'):
      ('<video class="bgv" style="object-fit:'+fitOf(bg.fit)+'" src="'+asset(bg.assetId)+'"'+bva+'></video>');
  }
  var dim=num(bg.dim,0);
  if(dim>0)h+='<div class="dim" style="opacity:'+Math.min(1,dim)+'"></div>';
  return h;
}
/* The slide up as the mirrored screen paints it: in that screen's theme, made
   by the computer and sent with the frame for this slide only. */
function themedSlide(c){
  var id=c.itemId+':'+(c.slide&&c.slide.id);
  return (disp.slide&&disp.slideFor===id)?disp.slide:c.slide;
}

/* A verse or an AI note set in the mirrored screen's theme, in the boxes its
   look maps them to: made by the computer and sent with the frame for this
   one only. Without it the page sets the verse or the note itself. */
/* The reference with its book named as the Bible it is from names it. */
function refOf(c){
  var v=(c.verses||[])[0],r=c.ref||'';
  return v&&v.localBook&&v.book&&r.indexOf(v.book)===0?v.localBook+r.slice(v.book.length):r;
}
function themedWords(c){
  var id=c.type==='scripture'?'scripture:'+c.ref+'|'+c.translation:'note:'+(c.note&&c.note.id);
  return (disp.slide&&disp.slideFor===id)?disp.slide:null;
}
function scriptureHtml(c){
  var vs=c.verses||[],i,body='';
  var style=disp.verseNumberStyle||'superscript';
  var showNum=disp.showVerseNumber!==false&&style!=='hidden';
  for(i=0;i<vs.length;i++){
    var v=vs[i]||{};
    if(showNum)body+=(style==='inline'?'<span class="vni">':'<sup class="vn">')+esc(v.verse)+(style==='inline'?'</span>':'</sup>');
    body+=esc(v.text)+' ';
  }
  if(!body)body=esc(refOf(c));
  /* A licensed translation keeps its abbreviation whatever the layout says. */
  var tr=((disp.showTranslationName!==false||c.licensed===true)&&c.translation)?'<span class="tr">'+esc(c.translation)+'</span>':'';
  var sbg=(disp.scriptureFill==='none')?'':'<div class="bg" style="background:#000"></div>';
  return sbg+onPage(USUAL,'<div class="script"><div class="vwrap">'+
    '<div class="verses fitme" data-max="118">'+body+'</div></div>'+
    '<div class="ref">'+esc(refOf(c))+tr+'</div></div>');
}
function noteHtml(n){
  n=n||{};
  var kind=disp.showNoteType?'<span class="notek">'+esc(n.type||'note')+'</span>':'';
  return onPage(USUAL,'<div class="note">'+kind+'<div class="notet fitme" data-max="82">'+esc(n.text||'')+'</div></div>');
}
function messageHtml(t){
  /* No fill: the projector paints no background for a message either, and the
     two surfaces have to agree or the same service looks different in the
     room and in a browser. */
  return onPage(USUAL,'<div class="msg"><div class="msgt fitme" data-max="190">'+
    esc(t||'').split('\n').join('<br>')+'</div></div>');
}
/*
 * Paints the media layer, and only rebuilds it when the asset changes.
 *
 * The key is the asset alone rather than the whole object, so adjusting the
 * fit or the dim restyles the element instead of reloading the clip.
 */
var mediaKey=null,mediaLook=null,mediaFit=null;
function mediaDim(m){return m.dim>0?'<div class="dim" style="background:rgba(0,0,0,'+Number(m.dim)+')"></div>':''}
function applyMedia(st){
  var m=(st&&st.live&&!st.blackout&&layerOn('media'))?st.media:null;
  var el=document.getElementById('medial');
  if(!el)return;
  var key=m?[m.type,m.assetId||m.value,m.loop,m.muted].join('|'):'';
  var look=m?[m.fit,m.dim,JSON.stringify(m.crop||null)].join('|'):'';
  if(key===mediaKey&&look===mediaLook)return;
  var sameClip=key===mediaKey,wasFit=mediaFit;
  mediaKey=key;mediaLook=look;mediaFit=m?m.fit:null;
  if(!m||m.type==='none'){el.innerHTML='';el.style.cssText='';return;}
  if(m.type==='video'){
    /* The same clip with its dim or plain fit changed keeps playing: only the
       dim and the fit are restyled, so a slider on the desk does not restart it. */
    var playing=sameClip?el.querySelector(':scope > video'):null;
    if(playing&&!layered(m.fit)&&!layered(wasFit)){
      playing.style.objectFit=fitOf(m.fit);
      var oldDim=el.querySelector(':scope > .dim');
      if(oldDim)oldDim.parentNode.removeChild(oldDim);
      el.insertAdjacentHTML('beforeend',mediaDim(m));
      return;
    }
    var src=m.assetId?asset(m.assetId):css(m.value);
    el.style.cssText='';
    el.innerHTML=(layered(m.fit)?
      framed('video',src,m.fit,m.crop,W,H,' autoplay'+(m.loop===false?'':' loop')+(m.muted===false?'':' muted')+' playsinline'):
      ('<video src="'+src+'" autoplay '+(m.loop===false?'':'loop ')+
      (m.muted===false?'':'muted ')+'playsinline style="object-fit:'+fitOf(m.fit)+'"></video>'))+
      mediaDim(m);
    startBlurs(el);
    return;
  }
  /* A picture in Scale + Blur or Custom Fit is drawn inside; any other is the layer's CSS background. */
  var pic=(m.type==='image'&&m.assetId&&layered(m.fit))?framed('image',asset(m.assetId),m.fit,m.crop,W,H,''):'';
  el.innerHTML=pic+mediaDim(m);
  el.style.cssText=bgCss(m);
}
/*
 * The desk's media controls: a pause holds the frame it was paused on, and a
 * seek moves the clip by as much as the desk moved it. Moved by the change in
 * when it went up, not by the clock: this browser's clock is not the desk's.
 */
var tKey=null,tAt=null,tPaused=null;
function syncTransport(st){
  var el=document.getElementById('medial');
  var v=el?el.querySelector('video'):null;
  var m=st&&st.media;
  if(!v||!m||m.type!=='video'){tKey=null;tAt=null;tPaused=null;return;}
  if(typeof m.volume==='number')v.volume=Math.max(0,Math.min(1,m.volume));
  var paused=typeof st.mediaPausedAt==='number';
  if(paused){
    if(!v.paused)v.pause();
    if(Math.abs(v.currentTime-st.mediaPausedAt)>0.15)v.currentTime=st.mediaPausedAt;
  }else{
    if(tKey===mediaKey&&tPaused===false&&tAt!=null&&st.mediaAt!=null&&st.mediaAt!==tAt)
      v.currentTime=Math.max(0,v.currentTime+(tAt-st.mediaAt)/1000);
    if(v.paused&&!(m.loop===false&&v.ended)){var p=v.play();if(p&&p.catch)p.catch(function(){});}
  }
  tKey=mediaKey;tAt=st.mediaAt;tPaused=paused;
}
function sceneHtml(st){
  if(!st||!st.live||st.blackout||!st.content||!layerOn('slides'))return '';
  var c=st.content;
  if(c.type==='slide')return slideHtml(themedSlide(c));
  if(c.type==='scripture'){var vs=themedWords(c);return vs?slideHtml(vs):scriptureHtml(c);}
  if(c.type==='note'){var ns=themedWords(c);return ns?slideHtml(ns):noteHtml(c.note);}
  if(c.type==='message')return messageHtml(c.text);
  return '';
}

/* ------------------------------------------------------------ autofit */

/* Words set as their language is, as the app's screens set them (shared/typesetting.ts). */
function setWords(n){
  var t=n.textContent||'',many=function(re){return (t.match(re)||[]).length};
  var ko=many(/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/g),kana=many(/[\u3041-\u309f\u30a1-\u30ff]/g),han=many(/[\u3400-\u9fff]/g);
  if(!(ko+kana+han))return;
  if(ko>kana+han){n.lang='ko';n.style.wordBreak='keep-all'}
  else if(kana*5>han){n.lang='ja';n.style.wordBreak='auto-phrase'}
  if(/^['"]?anton\b/i.test(n.style.fontFamily)){n.style.fontWeight=900;n.style.fontSynthesis='none'}
}
function fitOne(n){
  var p=n.parentNode;
  if(!p)return;
  setWords(n);
  var maxH=p.clientHeight||H,maxW=p.clientWidth||W;
  var hi=parseFloat(n.getAttribute('data-max'))||160,lo=8,best=lo,mid,i;
  if(!(hi>lo))hi=lo+1;
  for(i=0;i<13;i++){
    mid=(lo+hi)/2;
    n.style.fontSize=mid+'px';
    if(n.scrollHeight<=maxH+1&&n.scrollWidth<=maxW+1){best=mid;lo=mid}else{hi=mid}
  }
  n.style.fontSize=Math.max(8,Math.floor(best))+'px';
}
function fitAll(root){
  var ns=root.querySelectorAll('.fitme');
  for(var i=0;i<ns.length;i++)fitOne(ns[i]);
}

/* --------------------------------------------------- props, messages */

/*
 * The props and messages layers, one element per entry, keyed on the entry's
 * id and the moment it went up. An entry already on the page is left alone
 * unless its own contents change, so a ticker in it keeps running through
 * every unrelated update; one that comes down goes its way and is then removed.
 * Stacking is by z-index, never by moving an element, which would restart it.
 * Each moves inside its page (.pg), so how far is a part of the page whatever
 * the window's shape, as the app worked it out.
 */
var ovl={props:{},messages:{}};
/* How each comes up and goes, as the app worked it out (overlay-transition.ts): what to set on its element, and how long it takes. */
function moveOf(key){return (disp.moves&&disp.moves[key])||{up:'',away:'',ms:0}}
function applyOverlays(kind,list){
  var host=document.getElementById(kind==='props'?'propl':'msgl');
  if(!host)return;
  var held=ovl[kind],want={},order=[],i,key;
  if(layerOn(kind))for(i=0;i<(list||[]).length;i++){
    var en=list[i];
    if(!en||typeof en.id!=='string'||!en.slide)continue;
    key=en.id+':'+en.at;
    want[key]=en;order.push(key);
  }
  for(key in held){
    if(!Object.prototype.hasOwnProperty.call(held,key)||want[key])continue;
    (function(el){
      var go=el.go,wait=go.ms,move=el.getAnimations&&el.getAnimations()[0];
      function gone(){var pg=el.parentNode;if(pg&&pg.parentNode)pg.parentNode.removeChild(pg)}
      /* Taken down before it was all the way up: back the way it came, from where it is. (Not reverse(): it starts one that has not begun from its end.) */
      if(move&&move.playState==='running'){wait=Number(move.currentTime)||0;move.playbackRate=-1}
      else if(wait>0)el.style.cssText=go.away;
      if(wait>0)window.setTimeout(gone,wait+40);
      else gone();
    })(held[key]);
    delete held[key];
  }
  for(i=0;i<order.length;i++){
    key=order[i];
    var e=want[key],el=held[key];
    var fill=kind==='messages'?{layerId:e.textLayerId||firstText(e.slide),text:e.text,values:e.values}:null;
    var sig=JSON.stringify([e.slide,e.text||'',e.values||{}]);
    if(!el){
      el=document.createElement('div');
      el.className='ov';
      el.setAttribute('data-'+(kind==='props'?'prop':'message'),e.id);
      el.style.cssText=moveOf(key).up;
      var pg=document.createElement('div');
      pg.className='pg';
      pg.appendChild(el);
      host.appendChild(pg);
      held[key]=el;
    }
    /* The way it goes is the one chosen when it comes down, by which time the app no longer sends it. */
    el.go=moveOf(key);
    el.parentNode.style.zIndex=String(i+1);
    if(el.getAttribute('data-sig')===sig)continue;
    /* New, or edited while up: built again, on the clock it went up on. */
    el.setAttribute('data-sig',sig);
    el.setAttribute('data-at',String(e.at));
    var ps=sizeIn(e.slide.size);
    el.parentNode.setAttribute('data-w',String(ps.width));
    el.parentNode.setAttribute('data-h',String(ps.height));
    el.parentNode.style.cssText=placeCss(ps)+';z-index:'+(i+1);
    el.innerHTML=pageHtml(e.slide,fill);
    startBlurs(el);
    fitAll(el);
    startScrolls(el,e.at);
  }
}
/* A font arriving after the first layout changes how long the words are:
   measure again, on the same clocks, so nothing starts over. */
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(function(){
  var ts=document.querySelectorAll('.timerly'),t;
  for(t=0;t<ts.length;t++)ts[t].removeAttribute('data-shape');
  startScrolls(scenes[cur],prog&&prog.contentAt);
  var hosts=['props','messages'],j,key;
  for(j=0;j<hosts.length;j++){
    var held=ovl[hosts[j]];
    for(key in held)if(Object.prototype.hasOwnProperty.call(held,key))startScrolls(held[key],parseFloat(held[key].getAttribute('data-at')));
  }
});
function firstText(s){
  var ls=(s&&s.layers)||[];
  for(var i=0;i<ls.length;i++)if(ls[i]&&ls[i].kind==='text')return ls[i].id;
  return null;
}

/* ------------------------------------------------------------ present */

/* What the scene depends on besides the content: the mirrored screen's
   settings that change how this kind of content is drawn: the themed copy of
   it, and how verses read. Not its name, not the clock stamp, not the layers
   the scene is not, and not another kind's theme, so editing the scripture
   theme does not fade a slide into itself. */
function dispKey(c){
  var t=c&&c.type;
  return JSON.stringify([layerOn('slides'),
    t==='slide'?[disp.slideFor||null,disp.slide||null]:
    t==='scripture'?[disp.slideFor||null,disp.slide||null,disp.showTranslationName,disp.showVerseNumber,disp.verseNumberStyle,disp.scriptureFill,disp.fadeScripture]:
    t==='note'?[disp.slideFor||null,disp.slide||null,disp.showNoteType,disp.fadeNotes]:null]);
}

/* The next slide's pictures read in and decoded before it goes up, and the
   slide after it's read in, as the app's own screens do (ProgramView): a
   deck's picture was fetched over the network as its slide went up, and the
   slide came up with an empty picture first. Held until the slides after
   them. */
var ahead=[];
function picturesOf(c){
  var urls=[];
  if(!c||c.type!=='slide'||!c.slide)return urls;
  var bg=c.slide.background||{},ls=c.slide.layers||[];
  if(bg.type==='image'&&bg.assetId)urls.push(asset(bg.assetId));
  for(var i=0;i<ls.length;i++)if(ls[i]&&ls[i].kind==='image'){var u=src(ls[i]);if(u)urls.push(u)}
  return urls;
}
function readAhead(st){
  if(!st||typeof Image!=='function')return;
  var next=picturesOf(st.next),after=picturesOf(st.afterNext);
  if(!next.length&&!after.length)return;
  var held=[];
  for(var i=0;i<next.length;i++){
    var im=new Image();
    im.decoding='async';
    im.src=next[i];
    if(im.decode)im.decode().catch(function(){});
    held.push(im);
  }
  for(var j=0;j<after.length;j++){
    var ia=new Image();
    ia.src=after[j];
    held.push(ia);
  }
  ahead=held;
}
/* The pictures of the slide up and of the slide before it, kept decoded
   through verses and clears, as the app's own screens keep theirs
   (ProgramView): a deck's slide that came back after a verse, or the one
   gone back to, had its pictures let go with it and was decoded again as it
   went up. Let go once two other slides have been up. */
var kept=[];
function keepUp(st){
  if(!st||typeof Image!=='function')return;
  var c=st.content;
  if(!c||c.type!=='slide')return;
  var urls=picturesOf(c);
  var key=c.itemId+':'+c.slideIndex+'|'+urls.join('|');
  if(kept.length&&kept[0].key===key)return;
  var again=null,rest=[];
  for(var i=0;i<kept.length;i++){if(kept[i].key===key)again=kept[i];else rest.push(kept[i]);}
  var up=again;
  if(!up){
    up={key:key,ims:[]};
    for(var j=0;j<urls.length;j++){
      var im=new Image();
      im.decoding='async';
      im.src=urls[j];
      if(im.decode)im.decode().catch(function(){});
      up.ims.push(im);
    }
  }
  kept=[up].concat(rest).slice(0,2);
}
function apply(st){
  prog=st;
  readAhead(st);
  keepUp(st);
  var dark=!st||!st.live||st.blackout;
  black.style.opacity=dark?'1':'0';
  var off=document.getElementById('offair');
  if(off){
    var why=!st?'':(!st.live?${embed(tr('Output is off'))}:(st.blackout?${embed(tr('Blacked out'))}:''));
    off.firstChild.textContent=why+(why&&disp.mirroring?' · '+disp.mirroring:'');
    off.style.opacity=why?'1':'0';
  }
  // The media layer is independent of the crossfade, so it is applied on
  // every state — a media change with no slide change must still land.
  applyMedia(st);
  syncTransport(st);
  applyOverlays('props',st&&st.props);
  applyOverlays('messages',st&&st.messages);
  /* Rebuilt only when what it shows changes. It used to be rebuilt on every
     frame, and the crossfade from a slide to itself dipped the picture each
     time anything else changed — a prop going up, a screen renamed. */
  var key=st?JSON.stringify([st.content,st.live,st.blackout,dispKey(st.content)]):'null';
  if(key===lastKey){paintTimer();return}
  lastKey=key;
  var tr=(st&&st.transition)||{};
  var kind=tr.kind||'fade';
  var dur=(kind!=='none')?Math.max(0,num(tr.duration,240)):0;
  /* The mirrored screen's theme decides whether verses and notes fade. */
  var ct=st&&st.content;
  if(ct&&((ct.type==='scripture'&&disp.fadeScripture===false)||(ct.type==='note'&&disp.fadeNotes===false)))dur=0;
  /* A clear takes the slide down at once, as on the screens in the room
     (ProgramView brings nothing in for a cleared screen). */
  if(!ct)dur=0;
  var from=kind==='slide'?'translateX(6%)':(kind==='zoom'?'scale(1.06)':'none');
  var back=1-cur;
  scenes[back].style.transitionDuration=dur+'ms';
  scenes[cur].style.transitionDuration=dur+'ms';
  scenes[back].innerHTML=sceneHtml(st);
  startBlurs(scenes[back]);
  fitAll(scenes[back]);
  startScrolls(scenes[back],st&&st.contentAt);
  // Seed the incoming scene at its start pose with transitions off, then let
  // the next frame animate it in. Without the reflow the browser coalesces
  // both writes and nothing moves.
  scenes[back].style.transition='none';
  scenes[back].style.transform=from;
  scenes[back].style.opacity=dur?'0':'1';
  void scenes[back].offsetHeight;
  scenes[back].style.transition='';
  scenes[back].style.transitionDuration=dur+'ms';
  scenes[back].style.transform='none';
  scenes[back].style.opacity='1';
  scenes[cur].style.opacity='0';
  var old=cur;
  cur=back;
  window.clearTimeout(clearTimer);
  clearTimer=window.setTimeout(function(){scenes[old].innerHTML=''},dur+120);
  paintTimer();
}

/* -------------------------------------------------------------- timer */

function p2(n){return (n<10?'0':'')+n}
/* The second the app's screens show (timer.ts displaySeconds): rounded up
   while counting down, toward zero past it, so 4.2 s left is 0:05 and half a
   second over is still 0:00. */
function shown(sec){return sec>=0?Math.ceil(sec):Math.trunc(sec)}
function fmt(sec,mode){
  var v=shown(sec),neg=v<0,s=Math.abs(v);
  if(mode==='s')return (neg?'-':'')+s;
  var h=Math.floor(s/3600),m=Math.floor(s/60)%60,x=s%60;
  var body=(mode==='hms'||h>0)?(p2(h)+':'+p2(m)+':'+p2(x)):(Math.floor(s/60)+':'+p2(x));
  return (neg?'-':'')+body;
}
/* The timers, by id, as the app last said: once a second while one runs. In
   between, and through a drop in the wi-fi, each counts on here. */
var own={};
/* The one shown by what names no timer (src/shared/timers.ts SESSION_TIMER_ID); nothing shows it once it is deleted. */
var SESSION='__SESSION__';
function setOwn(list){
  var next={},i,t;
  for(i=0;list&&i<list.length;i++){
    t=list[i];
    if(t&&t.id)next[t.id]={t:t,v:num(t.value,num(t.seconds,0)),at:Date.now()};
  }
  own=next;
  paintTimer();
}
function ownNamed(name){
  var k=String(name).trim().toLowerCase(),id;
  for(id in own)if(Object.prototype.hasOwnProperty.call(own,id)&&String(own[id].t.name).trim().toLowerCase()===k)return id;
  return '';
}
/* The second one shows (src/shared/timers.ts shownSeconds), or null when there is no such timer. */
function ownNow(id){
  var e=Object.prototype.hasOwnProperty.call(own,id)?own[id]:null;
  if(!e)return null;
  var up=e.t.mode==='elapsed',v=e.v;
  if(e.t.running)v+=(up?1:-1)*(Date.now()-e.at)/1000;
  /* Below zero only once the app has said so: not every timer goes on there. */
  if(!up&&e.v>0&&v<0)v=0;
  return (up?Math.floor(v):Math.ceil(v))||0;
}
/* The live fill-ins in messages: the timers and the time of day. */
function paintTokens(){
  var toks=document.querySelectorAll('.tok'),i,now={};
  for(i=0;i<toks.length;i++){
    var k=toks[i].getAttribute('data-tok'),o=toks[i].getAttribute('data-own')||'',key=k+':'+o;
    if(!(key in now))now[key]=tokenNow(k,o);
    if(toks[i].textContent!==now[key])toks[i].textContent=now[key];
  }
}
/* A timer's digits. In one that pulses they are a new element each second, so the pop starts over. */
function putDigits(n,text){
  if(n.getAttribute('data-pulse')!=='1'){n.textContent=text;return}
  if(n.getAttribute('data-was')===text)return;
  n.setAttribute('data-was',text);
  n.innerHTML='<span style="display:inline-block;animation:__TICK__">'+esc(text)+'</span>';
}
/* A timer that fits its box is measured when its length changes (9:59 after
   10:00) and not each second, with its digits at 0 and at rest, as on the
   app's screens (lib/fit.ts). */
function fitDigits(n){
  if(!n.hasAttribute('data-max'))return;
  var text=n.textContent,zeros=text.replace(/[0-9]/g,'0'),at=n.firstElementChild||n;
  if(n.getAttribute('data-shape')===zeros)return;
  n.setAttribute('data-shape',zeros);
  at.textContent=zeros;
  if(at!==n)at.style.animation='none';
  fitOne(n);
  at.textContent=text;
  if(at!==n)at.style.animation='__TICK__';
}
/* A timer layer. */
function paintLayer(n,id){
  var s=ownNow(id),up=s!==null&&own[id].t.mode==='elapsed';
  if(s===null||(n.getAttribute('data-hide')==='1'&&!own[id].t.running)||(s===0&&!up&&n.getAttribute('data-end')==='hide')){
    n.style.visibility='hidden';
    return;
  }
  n.style.visibility='visible';
  putDigits(n,fmt(s,n.getAttribute('data-fmt')));
  fitDigits(n);
  if(!n.hasAttribute('data-ink'))n.setAttribute('data-ink',n.style.color);
  var blink=n.getAttribute('data-over')==='blink';
  if(s<0&&blink)n.classList.add('blink');else n.classList.remove('blink');
  n.style.color=s<0&&!blink?'#f87171':n.getAttribute('data-ink');
}
/* Every one on the page: on the slide, and in the props and messages over it. */
function paintTimer(){
  paintTokens();
  var ns=document.querySelectorAll('.timerly');
  for(var i=0;i<ns.length;i++)paintLayer(ns[i],ns[i].getAttribute('data-own')||SESSION);
}
window.setInterval(paintTimer,200);

/* ------------------------------------------------------------- socket */

var ws=null,tries=0,backoff=600,retryId=0;
function connect(){
  var url=(location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws';
  try{ws=new WebSocket(url)}catch(e){schedule();return}
  ws.onopen=function(){
    tries=0;backoff=600;net.style.opacity='0';
    try{ws.send('{"sub":["program","timers"]}')}catch(e){}
  };
  ws.onmessage=function(ev){
    var m=null;
    try{m=JSON.parse(ev.data)}catch(e){return}
    if(!m||!m.ch)return;
    var d=m.data||{};
    if(m.ch==='hello'){if(d.display){disp=d.display;paintScreenBg()}return}
    if(m.ch==='program'){
      if(d.display){disp=d.display;paintScreenBg();if(typeof disp.serverNow==='number')skew=disp.serverNow-Date.now()}
      apply(d.state||null);
      return;
    }
    if(m.ch==='timers'){setOwn(d.state);return}
  };
  ws.onerror=function(){try{ws.close()}catch(e){}};
  ws.onclose=function(){schedule()};
}
function schedule(){
  window.clearTimeout(retryId);
  tries++;
  if(tries>1)net.style.opacity='1';
  var wait=Math.min(15000,backoff)+Math.random()*300;
  backoff=Math.min(15000,Math.round(backoff*1.7));
  retryId=window.setTimeout(connect,wait);
}
document.addEventListener('visibilitychange',function(){
  if(!document.hidden&&(!ws||ws.readyState>1)){tries=0;backoff=600;window.clearTimeout(retryId);connect()}
});
connect();
})();
</script></body></html>`)

export const displayPage = (v: DisplayVars): string =>
  fill(DISPLAY(), {
    CFG: embed({
      version: v.version,
      display: v.display,
      entrance: { ms: ENTRANCE_MS, stagger: ENTRANCE_STAGGER_MS, rise: ENTRANCE_RISE, zoomFrom: ENTRANCE_ZOOM_FROM, easing: ENTRANCE_EASING },
      motion: { ease: EASE_CSS, travel: MOTION_TRAVEL, blur: MOTION_BLUR, zoomFrom: MOTION_ZOOM_FROM, size: SIZE_FROM, turn: TURN_FROM, float: FLOAT_TRAVEL, shine: SHINE_MASK }
    }),
    MOTION: motionKeyframes(),
    TICK: TICK_ANIMATION,
    SESSION: SESSION_TIMER_ID
  })

/* -------------------------------------------------------------- remote */

export interface RemoteVars {
  version: string
  token: string
  deviceName: string
}

const REMOTE = inLanguage(() => String.raw`<!doctype html><html lang="${pageLanguage()}"><head>
<meta charset="utf-8">${ICON}<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#050505"><title>${h(tr('AutoSermon Remote'))}</title><style>__CSS__
body{padding:0}
.wrap{max-width:430px;gap:0;padding:0 0 calc(8px + env(safe-area-inset-bottom))}
/* Header: what the output is doing, and the wall clock beside it. */
.rhead{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:calc(10px + env(safe-area-inset-top)) 20px 10px;border-bottom:1px solid var(--line-soft)}
.live{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--fg2)}
.live i{display:block;width:6px;height:6px;border-radius:50%;background:var(--line-hi);flex:none}
.live.on i{background:var(--ok)}
.live.on.wait i{animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
.clk{font-family:var(--mono);font-size:12px;color:var(--fg)}
/* Now showing: the same 16:9 the audience sees, so the operator is looking at
   a shape they recognise rather than a line of text. */
.now{flex:none;margin:16px 20px 0;border:1px solid var(--line);border-radius:10px;
  overflow:hidden;background:var(--surface)}
.now .pv{aspect-ratio:16/9;display:grid;place-items:center;padding:18px;text-align:center;background:#000}
.now .pvt{font-size:13px;line-height:1.35;color:#fff;overflow:hidden;
  display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical}
.now .pvk{font-family:var(--mono);font-size:9px;color:#888;margin-top:8px;letter-spacing:.06em}
.now.black .pv{background:#000}
.now.black .pvt{font-family:var(--mono);font-size:11px;color:var(--fg3)}
.now .ft{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;
  border-top:1px solid var(--line-soft);font-size:11px;color:var(--fg3)}
.now .ft b{font-weight:400;font-family:var(--mono);white-space:nowrap}
#nowl{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Timer: the value first, its transport beside it. */
.tmr{flex:none;margin:14px 20px 0;display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
.tmr .v{font-family:var(--mono);font-size:26px;font-weight:500;letter-spacing:-.03em;margin-top:2px}
.tmr .v.over{color:var(--dan)}
.tmr .k{font-size:11px;color:var(--fg3)}
.tmr .n{font-size:11px;color:var(--fg3);margin-top:3px;min-height:1.2em}
.tmr .keys{display:flex;gap:6px;flex:none}
.tmr .keys button{height:44px;padding:0 12px;border-radius:8px;background:transparent;
  font:400 12px/1 var(--mono);color:var(--fg)}
/* Advance: the button pressed most often is the biggest and the only light one. */
.deck{flex:1;min-height:150px;margin:14px 20px 0;display:grid;grid-template-columns:1fr 2fr;gap:10px}
.deck button{border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;
  padding:0;font-size:13px;color:var(--fg2)}
.deck .next{font-size:15px;color:#000}
.cuts{flex:none;margin:10px 20px 0;display:grid;gap:10px}
.cuts button{height:52px;padding:0;font-size:13px}
.rfoot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:14px 20px 8px;font-size:11px;color:var(--fg3)}
#toast{position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom));transform:translateX(-50%);
  background:var(--surface);border:1px solid var(--dan);color:#fca5a5;border-radius:10px;padding:10px 14px;
  font-size:12px;opacity:0;transition:opacity .25s ease;pointer-events:none;max-width:90vw}
#toast.show{opacity:1}
</style></head><body>
<div class="wrap">
<div class="rhead">
<span class="live wait" id="live"><i></i><span id="livet">${h(tr('Connecting'))}</span></span>
<span class="clk" id="clk">--:--</span>
</div>
<div class="now" id="nowbox">
<div class="pv"><div><div class="pvt" id="now">${h(tr('Nothing on screen'))}</div><div class="pvk" id="nowk"></div></div></div>
<div class="ft"><span id="nowl">${h(tr('Now showing'))}</span><b id="nowct"></b></div>
</div>
<div class="tmr">
<div><div class="k" id="tk">${h(tr('Timer'))}</div><div class="v" id="tv">--:--</div><div class="n" id="tn">${h(tr('idle'))}</div></div>
<div class="keys"><button id="tstart">${h(tr('Start'))}</button><button id="tpause">${h(tr('Pause'))}</button><button id="treset">${h(tr('Reset'))}</button></div>
</div>
<div class="deck">
<button id="prev"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"></path></svg>${h(tr('Previous'))}</button>
<button id="next" class="primary next"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"></path></svg>${h(tr('Next'))}</button>
</div>
<div class="cuts"><button id="clear">${h(tr('Clear output'))}</button></div>
<div class="rfoot"><span>__DEVICE__ &middot; v__VERSION__</span><a href="/" style="color:var(--fg2)">${h(tr('All pages'))} &rsaquo;</a></div>
</div>
<div id="toast"></div>
<script>
(function(){
'use strict';
var TOKEN=__TOKEN__;
var NOTES=${embed({ point: tr('Point'), quote: tr('Quote'), application: trx('sermon notes', 'Application'), summary: tr('Summary') })};
var tk=document.getElementById('tk'),tv=document.getElementById('tv'),tn=document.getElementById('tn'),now=document.getElementById('now');
var nowk=document.getElementById('nowk'),nowct=document.getElementById('nowct'),nowbox=document.getElementById('nowbox');
var clk=document.getElementById('clk');
var live=document.getElementById('live'),livet=document.getElementById('livet'),toast=document.getElementById('toast');
var tmr=null,prog=null,tBase=0,tAt=0,tRun=false,toastId=0;

function say(msg){
  toast.textContent=msg;toast.classList.add('show');
  window.clearTimeout(toastId);
  toastId=window.setTimeout(function(){toast.classList.remove('show')},2600);
}
function post(path,body){
  return fetch('/api/v1'+path,{
    method:'POST',
    headers:{'content-type':'application/json','x-autosermon-remote':TOKEN},
    credentials:'same-origin',
    body:JSON.stringify(body||{})
  }).then(function(r){
    /* The PIN changed, or the server restarted: back to the PIN page. */
    if(r.status===401){window.location.reload();return {}}
    return r.json().catch(function(){return {}}).then(function(j){
      if(!r.ok)throw new Error((j&&j.error)||${embed(tr('Something went wrong. Try again.'))});
      return j;
    });
  }).catch(function(e){say(e instanceof TypeError?${embed(tr('Could not reach the computer'))}:String(e&&e.message||e))});
}
function tap(id,fn){
  var el=document.getElementById(id);
  el.addEventListener('click',function(){
    if(navigator.vibrate)navigator.vibrate(8);
    fn();
  });
}
tap('tstart',function(){post('/timer/start')});
tap('tpause',function(){post('/timer/pause')});
tap('treset',function(){post('/timer/reset')});
tap('next',function(){post('/output/next')});
tap('prev',function(){post('/output/previous')});
tap('clear',function(){post('/output/clear')});

function p2(n){return (n<10?'0':'')+n}
/* The reference with its book named as the Bible it is from names it. */
function refOf(c){
  var v=(c.verses||[])[0],r=c.ref||'';
  return v&&v.localBook&&v.book&&r.indexOf(v.book)===0?v.localBook+r.slice(v.book.length):r;
}
/* The second the app's screens show (timer.ts displaySeconds). */
function shown(sec){return sec>=0?Math.ceil(sec):Math.trunc(sec)}
function fmt(sec){
  var v=shown(sec),neg=v<0,s=Math.abs(v);
  var h=Math.floor(s/3600),m=Math.floor(s/60)%60,x=s%60;
  return (neg?'-':'')+(h>0?(p2(h)+':'+p2(m)+':'+p2(x)):(Math.floor(s/60)+':'+p2(x)));
}
function paint(){
  if(tmr&&tmr.timerId===null){
    tk.textContent=${embed(tr('Timer'))};tv.textContent='--:--';tn.textContent=${embed(tr('no timers'))};tv.classList.remove('over');
  }else if(tmr){
    var up=tmr.mode==='elapsed',rem=tRun?tBase+(up?1:-1)*(Date.now()-tAt)/1000:tBase;
    if(up)rem=Math.floor(rem);
    /* The session on it, by name. */
    tk.textContent=tmr.label||${embed(tr('Timer'))};
    tv.textContent=fmt(rem);
    if(shown(rem)<0)tv.classList.add('over');else tv.classList.remove('over');
    tn.textContent=(tRun?${embed(tr('running'))}:${embed(tr('paused'))})+' · '+(up?${embed(tr('elapsed'))}:tmr.mode==='countto'?${embed(tr('to {time}'))}.split('{time}').join(tmr.targetTime||'--:--'):${embed(tr('{minutes} min'))}.split('{minutes}').join(Math.round((tmr.duration||0)/60)));
    if(tRun)live.classList.remove('wait');
  }
  if(prog){
    /*
     * The preview shows the words, the line under it shows where they come
     * from, and the corner shows the position in the deck. Cramming all three
     * into one sentence — which is what this used to do — meant the thing the
     * operator actually reads at a glance was buried mid-string.
     */
    var c=prog.content,body='',key='',count='';
    if(c&&c.type==='slide'){
      // A slide keeps its words in its text layers, so the preview reads them
      // out rather than showing the operator the slide's filing label.
      var ls=(c.slide&&c.slide.layers)||[],words=[];
      for(var i=0;i<ls.length;i++){
        if(ls[i]&&ls[i].kind==='text'&&ls[i].visible!==false&&ls[i].text)words.push(String(ls[i].text));
      }
      body=words.join(' ')||(c.slide&&(c.slide.title||c.slide.group))||${embed(tr('Slide'))};
      key=String((c.slide&&(c.slide.group||c.slide.title))||'');
      count=${embed(tr('Slide {number}'))}.split('{number}').join((c.slideIndex||0)+1);
    }else if(c&&c.type==='scripture'){
      body=String((c.verses&&c.verses.map(function(x){return (x&&x.text)||''}).join(' ').trim())||refOf(c)||${embed(tr('Scripture'))});
      key=String(refOf(c)+' '+(c.translation||'')).trim().toUpperCase();
    }else if(c&&c.type==='message'){
      body=String(c.text||'');
    }else if(c&&c.type==='note'){
      body=String((c.note&&c.note.text)||${embed(tr('Note'))});
      key=String(NOTES[c.note&&c.note.type]||${embed(tr('Note'))}).toUpperCase();
    }
    if(prog.blackout){body=${embed(tr('BLACKOUT'))};key='';}
    else if(!prog.live){body=${embed(tr('OUTPUT OFF'))};key='';}
    else if(!body){body=${embed(tr('Nothing on screen'))};key='';}
    now.textContent=body;
    nowk.textContent=key;
    nowct.textContent=count;
    /* Props and messages up over it, by name, so Clear output says what it will take down. */
    var over=[],ps=prog.props||[],msgs=prog.messages||[],j;
    for(j=0;j<ps.length;j++)if(ps[j]&&ps[j].name)over.push(String(ps[j].name));
    for(j=0;j<msgs.length;j++)if(msgs[j]&&msgs[j].name)over.push(String(msgs[j].name));
    document.getElementById('nowl').textContent=${embed(tr('Now showing'))}+(over.length?' · '+over.join(', '):'');
    if(prog.blackout||!prog.live)nowbox.classList.add('black');else nowbox.classList.remove('black');
  }
  // The wall clock, because a phone held in one hand is covering its own.
  var d=new Date();
  clk.textContent=p2(d.getHours())+':'+p2(d.getMinutes());
}
window.setInterval(paint,250);

var ws=null,backoff=600,retryId=0;
function connect(){
  try{ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws')}catch(e){again();return}
  ws.onopen=function(){
    backoff=600;live.classList.add('on');live.classList.remove('wait');livet.textContent=${embed(tr('Connected'))};
    try{ws.send('{"sub":["program","timer"]}')}catch(e){}
  };
  ws.onmessage=function(ev){
    var m=null;
    try{m=JSON.parse(ev.data)}catch(e){return}
    if(!m||!m.ch)return;
    var d=m.data||{};
    if(m.ch==='program'){prog=d.state||null;paint()}
    else if(m.ch==='timer'){tmr=d.state||d;tBase=(tmr&&typeof tmr.remaining==='number')?tmr.remaining:0;tAt=Date.now();tRun=!!(tmr&&tmr.running);paint()}
  };
  ws.onerror=function(){try{ws.close()}catch(e){}};
  ws.onclose=function(){live.classList.remove('on');live.classList.add('wait');livet.textContent=${embed(tr('Reconnecting'))};again()};
}
function again(){
  window.clearTimeout(retryId);
  var wait=Math.min(12000,backoff)+Math.random()*250;
  backoff=Math.min(12000,Math.round(backoff*1.7));
  retryId=window.setTimeout(connect,wait);
}
document.addEventListener('visibilitychange',function(){
  if(!document.hidden&&(!ws||ws.readyState>1)){backoff=600;window.clearTimeout(retryId);connect()}
});
connect();
})();
</script></body></html>`)

export const remotePage = (v: RemoteVars): string =>
  fill(REMOTE(), {
    CSS: SHELL_CSS,
    TOKEN: embed(v.token),
    VERSION: escapeHtml(v.version),
    DEVICE: escapeHtml(v.deviceName)
  })

/* --------------------------------------------------------------- media */

export interface MediaVars {
  version: string
  maxBytes: number
  accept: string
  /** Named on the page so a volunteer knows which computer they are feeding. */
  deviceName: string
}

const MEDIA = inLanguage(() => String.raw`<!doctype html><html lang="${pageLanguage()}"><head>
<meta charset="utf-8">${ICON}<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#050505"><title>${h(tr('AutoSermon Media'))}</title><style>__CSS__
body{padding:0}
.wrap{max-width:430px;gap:0;padding:0 0 calc(8px + env(safe-area-inset-bottom))}
.mhead{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:calc(10px + env(safe-area-inset-top)) 20px 10px;border-bottom:1px solid var(--line-soft)}
.mhead .t{font-weight:500;font-size:14px}
.mhead .s{font-size:11px;color:var(--fg3)}
.mhead .s b{font-weight:400;color:var(--fg2)}
.body{flex:1;min-height:0;overflow-y:auto;padding:16px 20px;display:flex;flex-direction:column;gap:14px}
/* The drop zone is dashed so it reads as a target rather than a card. */
#drop{height:150px;flex:none;border:1px dashed var(--line-hi);border-radius:14px;background:var(--surface);
  color:var(--fg);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;
  text-align:center;padding:0 18px}
#drop:hover,#drop.hot{border-color:var(--fg3)}
#drop.hot{background:#101010}
#drop .ic{width:40px;height:40px;border:1px solid var(--line);border-radius:10px;display:grid;place-items:center}
#drop .h{font-size:14px;font-weight:500}
#drop .s{font-size:11px;color:var(--fg3);white-space:normal}
#pick{display:none}
.qhead{display:flex;justify-content:space-between;gap:8px;font-size:11px;color:var(--fg3);padding-bottom:6px}
#list{display:flex;flex-direction:column}
.file{display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--line-soft)}
.file .kind{width:44px;height:30px;flex:none;border-radius:4px;background:var(--surface);border:1px solid var(--line);
  display:grid;place-items:center;font-family:var(--mono);font-size:9px;color:#888}
.file .mid{flex:1;min-width:0}
.file .line{display:flex;justify-content:space-between;gap:8px;font-size:12px}
.file .n{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--fg)}
.file .p{font-family:var(--mono);color:var(--fg3);flex:none}
.bar{display:block;height:3px;border-radius:2px;background:var(--line-soft);margin-top:7px;overflow:hidden}
.bar i{display:block;height:100%;width:0;background:var(--fg2);transition:width .18s linear}
.file.ok .kind{border-color:var(--ok);color:var(--ok)}
.file.ok .bar i{background:var(--ok)}
.file.ok .p{color:var(--ok)}
.file.bad .kind{border-color:var(--dan);color:var(--dan)}
.file.bad .p{color:#fca5a5}
</style></head><body>
<div class="wrap">
<div class="mhead"><span class="t">${h(tr('Upload media'))}</span><span class="s">${h(tr('to {computer}')).replace('{computer}', '<b>__DEVICE__</b>')}</span></div>
<div class="body">
<button id="drop">
<span class="ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M6 10l6-6 6 6M4 20h16"></path></svg></span>
<span class="h">${h(tr('Choose photos or videos'))}</span>
<span class="s">${h(tr('{kinds} · up to {size} each', { kinds: '__ACCEPT__', size: '__MAXTEXT__' }))}</span>
</button>
<input id="pick" type="file" multiple accept="__ACCEPTATTR__">
<div>
<div class="qhead">${h(tr('Uploads'))}<span class="mono" id="qsum">${h(tr('nothing yet'))}</span></div>
<div id="list"></div>
</div>
</div>
<div class="foot" style="padding:12px 20px 0"><a href="/" style="color:var(--fg2)">${h(tr('All pages'))} &rsaquo;</a></div>
</div>
<script>
(function(){
'use strict';
var MAX=__MAX__;
var drop=document.getElementById('drop'),pick=document.getElementById('pick'),list=document.getElementById('list');
var qsum=document.getElementById('qsum');
drop.addEventListener('click',function(){pick.click()});
pick.addEventListener('change',function(){send(pick.files);pick.value=''});
['dragenter','dragover'].forEach(function(t){
  drop.addEventListener(t,function(e){e.preventDefault();drop.classList.add('hot')});
});
['dragleave','drop'].forEach(function(t){
  drop.addEventListener(t,function(e){e.preventDefault();drop.classList.remove('hot')});
});
drop.addEventListener('drop',function(e){if(e.dataTransfer&&e.dataTransfer.files)send(e.dataTransfer.files)});

function human(n){
  var u=${embed([0, 1, 2, 3].map((unit) => inBytes('{n}', unit)))},i=n?Math.min(3,Math.floor(Math.log(n)/Math.log(1024))):0;
  return u[i].split('{n}').join((n/Math.pow(1024,i)).toFixed(i?1:0).replace('.',${embed(decimalMark())}));
}
var queued=0,done=0;
function summarise(){
  qsum.textContent=queued?${embed(tr('{done} of {total} sent'))}.split('{done}').join(done).split('{total}').join(queued):${embed(tr('nothing yet'))};
}
function kindOf(file){
  var t=String(file.type||'');
  if(t.indexOf('video/')===0)return 'VID';
  if(t.indexOf('audio/')===0)return 'AUD';
  if(t.indexOf('image/')===0)return (t.split('/')[1]||'IMG').slice(0,4).toUpperCase();
  return 'FILE';
}
function row(file,meta){
  var d=document.createElement('div');
  d.className='file';
  d.innerHTML='<span class="kind"></span><span class="mid"><span class="line">'+
    '<span class="n"></span><span class="p"></span></span>'+
    '<span class="bar"><i></i></span></span>';
  d.querySelector('.kind').textContent=kindOf(file);
  d.querySelector('.n').textContent=file.name;
  d.querySelector('.p').textContent=meta;
  list.insertBefore(d,list.firstChild);
  return {box:d,pct:d.querySelector('.p'),fill:d.querySelector('.bar > i')};
}
function send(files){
  var i;
  for(i=0;i<files.length;i++)one(files[i]);
}
function one(file){
  var r=row(file,human(file.size));
  queued++;summarise();
  if(file.size>MAX){r.box.className='file bad';r.pct.textContent=${embed(tr('too big'))};return}
  var fd=new FormData();
  fd.append('file',file,file.name);
  var xhr=new XMLHttpRequest();
  xhr.open('POST','/media/upload');
  xhr.withCredentials=true;
  xhr.upload.onprogress=function(e){
    if(!e.lengthComputable)return;
    var p=Math.round(e.loaded/e.total*100);
    r.pct.textContent=p+'%';
    r.fill.style.width=p+'%';
  };
  xhr.onload=function(){
    var j=null;
    try{j=JSON.parse(xhr.responseText)}catch(e){}
    if(xhr.status>=200&&xhr.status<300&&j&&j.ok){
      r.box.className='file ok';r.pct.textContent=${embed(tr('added'))};r.fill.style.width='100%';
      done++;summarise();
    }else{
      r.box.className='file bad';
      r.pct.textContent=(j&&j.error)||${embed(tr('failed'))};
      if(xhr.status===401)window.location.reload();
    }
  };
  xhr.onerror=function(){r.box.className='file bad';r.pct.textContent=${embed(tr('network error'))}};
  xhr.send(fd);
}
})();
</script></body></html>`)

export const mediaPage = (v: MediaVars): string =>
  fill(MEDIA(), {
    CSS: SHELL_CSS,
    MAX: String(v.maxBytes),
    MAXTEXT: inBytes(Math.round(v.maxBytes / (1024 * 1024)), 2),
    ACCEPT: escapeHtml(v.accept),
    ACCEPTATTR: 'image/*,video/*,audio/*',
    DEVICE: escapeHtml(v.deviceName),
    VERSION: escapeHtml(v.version)
  })

/* ------------------------------------------------------------ messages */

/** A message as the phone page and GET /api/v1/messages list it. */
export interface PhoneMessage {
  id: string
  name: string
  /** The words, with their fill-ins still in them. */
  text: string
  /** The fill-ins to type a value for. {Timer} and {Clock} fill themselves and are not among them. */
  fields: string[]
  up: boolean
}

export interface MessagesVars {
  version: string
  /** The remote session, sent back with each request as the remote page does. */
  token: string
  deviceName: string
  /** Only the messages marked for the phone page. */
  messages: PhoneMessage[]
}

/*
 * The phone page for messages: the nursery or the welcome desk types a name
 * and puts a message up without walking to the booth.
 *
 * Each message is a card with a field for each fill-in and Show / Hide. The
 * cards are built from the list the page is served with and refreshed from
 * the API when the phone wakes, so a name being typed survives a refresh; the
 * program feed says which are up, the way the remote follows the output.
 */
const MESSAGES = inLanguage(() => String.raw`<!doctype html><html lang="${pageLanguage()}"><head>
<meta charset="utf-8">${ICON}<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#050505"><title>${h(tr('AutoSermon Messages'))}</title><style>__CSS__
body{padding:0}
.wrap{max-width:430px;gap:0;padding:0 0 calc(8px + env(safe-area-inset-bottom))}
.mhead{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:calc(10px + env(safe-area-inset-top)) 20px 10px;border-bottom:1px solid var(--line-soft)}
.mhead .t{flex:none;font-weight:500;font-size:14px}
.live{display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;color:var(--fg2)}
.live i{display:block;width:6px;height:6px;border-radius:50%;background:var(--line-hi);flex:none}
.live.on i{background:var(--ok)}
.live span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#list{flex:1;display:flex;flex-direction:column;gap:10px;padding:16px 20px}
.msg{display:flex;flex-direction:column;gap:12px;padding:14px;min-width:0;
  border:1px solid var(--line);border-radius:12px;background:var(--surface)}
.msg.up.live{border-color:rgba(70,167,88,.6)}
.msg .top{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
.msg .n{min-width:0;font-weight:500;font-size:15px;overflow-wrap:anywhere}
.msg .st{flex:none;display:none;align-items:center;gap:6px;font-size:11px;color:var(--fg2)}
.msg .st i{display:block;width:6px;height:6px;border-radius:50%;background:var(--line-hi)}
.msg.up .st{display:flex}
.msg.up.live .st{color:var(--ok)}
.msg.up.live .st i{background:var(--ok)}
.msg .pv{font-size:13px;line-height:1.45;color:var(--fg2);overflow-wrap:anywhere}
.msg label{display:flex;flex-direction:column;gap:6px;font-size:11px;color:var(--fg3)}
.msg input.bad{border-color:var(--dan)}
.msg .keys{display:grid;grid-template-columns:2fr 1fr;gap:8px}
.msg .keys button{height:48px;padding:0 10px}
.msg .e{font-size:12px;color:#fca5a5;line-height:1.4}
.msg .e:empty{display:none}
.empty{display:flex;flex-direction:column;gap:6px;padding:28px 16px;text-align:center;
  border:1px dashed var(--line);border-radius:12px}
.empty b{font-weight:500;font-size:14px}
.empty span{font-size:12px;color:var(--fg3)}
.rfoot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:14px 20px 8px;font-size:11px;color:var(--fg3)}
</style></head><body>
<div class="wrap">
<div class="mhead"><span class="t">${h(tr('Messages'))}</span><span class="live" id="live"><i></i><span>__DEVICE__</span></span></div>
<div id="list"></div>
<div class="rfoot"><span>v__VERSION__</span><a href="/" style="color:var(--fg2)">${h(tr('All pages'))} &rsaquo;</a></div>
</div>
<script>
(function(){
'use strict';
var TOKEN=__TOKEN__;
var LIST=__LIST__;
var list=document.getElementById('list'),live=document.getElementById('live');
var cards={},prog=null,skew=0,empty=null;
/* The fill-ins as src/shared/messages.ts reads them, for the preview. */
var TOKRX=/\{([\p{L}\p{N}][\p{L}\p{M}\p{N} _-]{0,31})\}/gu;

function call(method,path,body){
  return fetch('/api/v1'+path,{
    method:method,
    headers:{'content-type':'application/json','x-autosermon-remote':TOKEN},
    credentials:'same-origin',
    body:body===undefined?undefined:JSON.stringify(body)
  }).then(function(r){
    /* The PIN changed, or the server restarted: back to the PIN page. */
    if(r.status===401){window.location.reload();return null}
    return r.json().catch(function(){return {}}).then(function(j){
      if(!r.ok)throw new Error((j&&j.error)||${embed(tr('Something went wrong. Try again.'))});
      return j;
    });
  });
}
function el(tag,cls,text){
  var e=document.createElement(tag);
  if(cls)e.className=cls;
  if(text!=null)e.textContent=text;
  return e;
}
function values(c){
  var v={},i;
  for(i=0;i<c.inputs.length;i++)v[c.inputs[i].getAttribute('data-field')]=c.inputs[i].value.trim();
  return v;
}
/* The words as they will read, with what has been typed so far. */
function preview(c){
  var v=values(c),fields=c.m.fields;
  c.pv.textContent=String(c.m.text||'').replace(TOKRX,function(all,name){
    var k=name.trim().toLowerCase(),i;
    for(i=0;i<fields.length;i++)if(fields[i].toLowerCase()===k)return v[fields[i]]||all;
    return all;
  });
}
function build(m){
  var c={m:m,inputs:[]},i;
  c.box=el('div','msg');
  c.box.setAttribute('data-message',m.id);
  var top=el('div','top');
  c.name=el('span','n',m.name);
  c.st=el('span','st');
  c.st.appendChild(el('i'));
  c.stt=el('span');
  c.st.appendChild(c.stt);
  top.appendChild(c.name);
  top.appendChild(c.st);
  c.box.appendChild(top);
  c.pv=el('div','pv');
  c.box.appendChild(c.pv);
  for(i=0;i<m.fields.length;i++){
    var lab=el('label',null,m.fields[i]);
    var inp=document.createElement('input');
    inp.type='text';
    inp.maxLength=200;
    inp.autocomplete='off';
    inp.setAttribute('data-field',m.fields[i]);
    inp.addEventListener('input',function(){this.classList.remove('bad');c.err.textContent='';preview(c)});
    inp.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();show(c)}});
    lab.appendChild(inp);
    c.box.appendChild(lab);
    c.inputs.push(inp);
  }
  var keys=el('div','keys');
  c.show=el('button','primary',${embed(tr('Show'))});
  c.show.type='button';
  c.hide=el('button',null,${embed(tr('Hide'))});
  c.hide.type='button';
  keys.appendChild(c.show);
  keys.appendChild(c.hide);
  c.box.appendChild(keys);
  c.err=el('div','e');
  c.box.appendChild(c.err);
  c.show.addEventListener('click',function(){show(c)});
  c.hide.addEventListener('click',function(){hide(c)});
  preview(c);
  return c;
}
/* Cards for the list: one kept is left where it is, so a name being typed survives. */
function render(ms){
  var seen={},i,j,c,m,kept;
  for(i=0;i<ms.length;i++){
    m=ms[i];
    seen[m.id]=1;
    c=cards[m.id];
    kept=null;
    if(c&&c.m.fields.join('\n')!==m.fields.join('\n')){
      kept=values(c);
      if(c.box.parentNode)c.box.parentNode.removeChild(c.box);
      c=null;
    }
    if(!c){
      c=build(m);
      cards[m.id]=c;
      if(kept)for(j=0;j<c.inputs.length;j++)c.inputs[j].value=kept[c.inputs[j].getAttribute('data-field')]||'';
    }
    c.m=m;
    c.name.textContent=m.name;
    preview(c);
    if(list.children[i]!==c.box)list.insertBefore(c.box,list.children[i]||null);
  }
  for(var id in cards){
    if(!Object.prototype.hasOwnProperty.call(cards,id)||seen[id])continue;
    if(cards[id].box.parentNode)cards[id].box.parentNode.removeChild(cards[id].box);
    delete cards[id];
  }
  if(ms.length===0&&!empty){
    empty=el('div','empty');
    empty.appendChild(el('b',null,${embed(tr('No messages'))}));
    empty.appendChild(el('span',null,${embed(tr('Turn on Phone page for a message in the Messages tab'))}));
    list.appendChild(empty);
  }else if(ms.length>0&&empty){
    if(empty.parentNode)empty.parentNode.removeChild(empty);
    empty=null;
  }
  paint();
}
/* The entry for a message on the screens: the program feed's, else the list's. */
function upEntry(c){
  if(prog){
    var ms=prog.messages||[],i;
    for(i=0;i<ms.length;i++)if(ms[i]&&ms[i].id===c.m.id)return ms[i];
    return null;
  }
  return c.m.up?{id:c.m.id,until:null}:null;
}
function paint(){
  var onWall=!prog||(!!prog.live&&!prog.blackout);
  for(var id in cards){
    if(!Object.prototype.hasOwnProperty.call(cards,id))continue;
    var c=cards[id],e=upEntry(c);
    c.box.classList.toggle('up',!!e);
    c.box.classList.toggle('live',!!e&&onWall);
    c.box.setAttribute('data-up',e?'true':'false');
    if(!c.busy){c.show.textContent=e?${embed(tr('Update'))}:${embed(tr('Show'))};c.hide.disabled=!e}
    if(!e){c.stt.textContent='';continue}
    if(!onWall){c.stt.textContent=prog&&prog.blackout?${embed(tr('Blacked out'))}:${embed(tr('Audience off'))};continue}
    var left=typeof e.until==='number'?Math.max(0,Math.ceil((e.until-(Date.now()+skew))/1000)):null;
    c.stt.textContent=left===null?${embed(tr('On screen'))}:${embed(tr('On screen · {seconds}s'))}.split('{seconds}').join(left);
  }
}
function busy(c,on){
  c.busy=on;
  c.show.disabled=on;
  c.hide.disabled=on;
  if(!on)paint();
}
/* Says what went wrong on the card, and fetches the list again: a refusal usually means it changed. */
function failed(c,e){
  c.err.textContent=e instanceof TypeError?${embed(tr('Could not reach the computer'))}:String((e&&e.message)||e);
  refresh();
}
/* Marks a message up or down at once, before the feed confirms it. */
function mark(id,up){
  if(!prog)return;
  var ms=(prog.messages||[]).filter(function(x){return x&&x.id!==id});
  if(up){
    var had=null,i,old=prog.messages||[];
    for(i=0;i<old.length;i++)if(old[i]&&old[i].id===id)had=old[i];
    ms.push(had||{id:id,until:null});
  }
  prog.messages=ms;
}
function show(c){
  var v=values(c),i,f;
  for(i=0;i<c.inputs.length;i++){
    f=c.inputs[i].getAttribute('data-field');
    if(!v[f]){
      c.inputs[i].classList.add('bad');
      c.inputs[i].focus();
      c.err.textContent=${embed(tr('Fill in {field}'))}.split('{field}').join(f);
      return;
    }
  }
  if(navigator.vibrate)navigator.vibrate(8);
  c.err.textContent='';
  busy(c,true);
  call('POST','/messages/show',{id:c.m.id,values:v}).then(function(j){
    if(j){c.m.up=true;mark(c.m.id,true)}
  }).catch(function(e){failed(c,e)}).then(function(){busy(c,false)});
}
function hide(c){
  if(navigator.vibrate)navigator.vibrate(8);
  c.err.textContent='';
  busy(c,true);
  call('POST','/messages/hide',{id:c.m.id}).then(function(j){
    if(j){c.m.up=false;mark(c.m.id,false)}
  }).catch(function(e){failed(c,e)}).then(function(){busy(c,false)});
}
function refresh(){
  call('GET','/messages').then(function(j){if(j&&j.messages)render(j.messages)}).catch(function(){});
}

render(LIST);
window.setInterval(paint,500);
window.setInterval(refresh,30000);

var ws=null,backoff=600,retryId=0;
function connect(){
  try{ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws')}catch(e){again();return}
  ws.onopen=function(){
    backoff=600;
    live.classList.add('on');
    try{ws.send('{"sub":["program"]}')}catch(e){}
    refresh();
  };
  ws.onmessage=function(ev){
    var m=null;
    try{m=JSON.parse(ev.data)}catch(e){return}
    if(!m||m.ch!=='program')return;
    var d=m.data||{};
    if(d.display&&typeof d.display.serverNow==='number')skew=d.display.serverNow-Date.now();
    prog=d.state||null;
    paint();
  };
  ws.onerror=function(){try{ws.close()}catch(e){}};
  ws.onclose=function(){live.classList.remove('on');again()};
}
function again(){
  window.clearTimeout(retryId);
  var wait=Math.min(12000,backoff)+Math.random()*250;
  backoff=Math.min(12000,Math.round(backoff*1.7));
  retryId=window.setTimeout(connect,wait);
}
document.addEventListener('visibilitychange',function(){
  if(document.hidden)return;
  refresh();
  if(!ws||ws.readyState>1){backoff=600;window.clearTimeout(retryId);connect()}
});
connect();
})();
</script></body></html>`)

export const messagesPage = (v: MessagesVars): string =>
  fill(MESSAGES(), {
    CSS: SHELL_CSS,
    VERSION: escapeHtml(v.version),
    DEVICE: escapeHtml(v.deviceName),
    TOKEN: embed(v.token),
    // Last: nothing substituted after it can reach into the words of a message.
    LIST: embed(v.messages)
  })

/* ------------------------------------------------------------- pin gate */

const PIN = inLanguage(() => String.raw`<!doctype html><html lang="${pageLanguage()}"><head>
<meta charset="utf-8">${ICON}<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#050505"><title>AutoSermon __TITLE__</title><style>__CSS__
.wrap{max-width:340px;justify-content:center;gap:20px}
.pinbox{display:flex;flex-direction:column;gap:10px;padding:14px;border:1px solid var(--line-soft);border-radius:12px}
.pinbox input{text-align:center;font-family:var(--mono);font-size:20px;letter-spacing:.4em;height:52px;padding:0}
.pinbox button{width:100%}
</style></head><body>
<div class="wrap">
<div class="head">
<div class="brand">${MARK}<b>__TITLE__</b></div>
<div class="status"><span class="dot idle"></span>${h(tr('Locked'))}</div>
</div>
<form class="pinbox" method="post" action="__ACTION__">
<div class="lbl">${h(tr('Enter the PIN'))}</div>
<input type="password" name="pin" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="${h(tr('PIN'))}" autofocus>
<button class="primary" type="submit">${h(tr('Unlock'))}</button>
__ERROR__
</form>
<div class="foot"><a href="/" style="color:var(--fg2)">${h(tr('All pages'))} &rsaquo;</a></div>
</div></body></html>`)

export interface PinVars {
  /** The page being unlocked: "Upload media", "Remote control", "Messages". */
  title: string
  /** Where the form posts: /media/pin, /remote/pin, /messages/pin. */
  action: '/media/pin' | '/remote/pin' | '/messages/pin'
  error?: string
}

/**
 * The PIN gate in front of a page that changes something on this computer.
 *
 * It said "4-digit code", and a PIN can be up to eight digits.
 */
export const pinPage = (v: PinVars): string =>
  fill(PIN(), {
    CSS: SHELL_CSS,
    TITLE: escapeHtml(v.title),
    ACTION: v.action,
    ERROR: v.error ? `<div class="err">${escapeHtml(v.error)}</div>` : ''
  })

/* --------------------------------------------------------------- error */

const ERROR = inLanguage(() => String.raw`<!doctype html><html lang="${pageLanguage()}"><head>
<meta charset="utf-8">${ICON}<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#050505"><title>AutoSermon</title><style>__CSS__
.wrap{max-width:340px;justify-content:center;gap:16px;text-align:center;align-items:center}
.code{font-family:var(--mono);font-size:38px;font-weight:500;letter-spacing:-.03em}
.code.word{font-family:inherit;font-size:18px;font-weight:600;letter-spacing:0}
.msg{font-size:12px;color:var(--fg3);line-height:1.5}
</style></head><body>
<div class="wrap">
<div class="brand">${MARK}<b>AutoSermon</b></div>
<div class="__KIND__">__CODE__</div>
<div class="msg">__MESSAGE__</div>
<a class="pill" href="/">${h(tr('All pages'))}</a>
</div></body></html>`)

export const errorPage = (code: number, message: string): string =>
  fill(ERROR(), { CSS: SHELL_CSS, KIND: 'code', CODE: String(code), MESSAGE: escapeHtml(message) })

/** A page that is not available here, named, with what to do about it. */
export const noticePage = (title: string, message: string): string =>
  fill(ERROR(), { CSS: SHELL_CSS, KIND: 'code word', CODE: escapeHtml(title), MESSAGE: escapeHtml(message) })
