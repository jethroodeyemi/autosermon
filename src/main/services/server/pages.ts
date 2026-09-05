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

const fill = (template: string, vars: Record<string, string>): string => {
  let out = template
  for (const [key, value] of Object.entries(vars)) out = out.split(`__${key}__`).join(value)
  return out
}

/* ------------------------------------------------------------ shared css */

const SHELL_CSS = String.raw`
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{color-scheme:dark;--bg:#08090c;--card:#12141a;--line:#242833;--fg:#e9ecf2;--mut:#8c93a4;--acc:#f0a24b;--ok:#22c55e;--dan:#ef4444}
html,body{min-height:100%;background:var(--bg);color:var(--fg);
  font:400 16px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  -webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
body{padding:max(18px,env(safe-area-inset-top)) 18px calc(24px + env(safe-area-inset-bottom))}
.wrap{max-width:680px;margin:0 auto}
h1{font-size:22px;font-weight:650;letter-spacing:-.01em}
h2{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);margin:26px 0 10px}
p{color:var(--mut);font-size:14px}
a{color:inherit;text-decoration:none}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:6px}
.dot{width:11px;height:11px;border-radius:50%;background:var(--acc);box-shadow:0 0 14px rgba(240,162,75,.65);flex:none}
.card{display:block;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:15px 16px;margin-bottom:10px}
.card .t{font-weight:600;font-size:16px}
.card .s{color:var(--mut);font-size:13px;margin-top:3px}
.row{display:flex;gap:10px;flex-wrap:wrap}
.pill{border:1px solid var(--line);border-radius:999px;padding:5px 11px;font-size:12.5px;color:var(--mut);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
button,.btn{-webkit-appearance:none;appearance:none;border:1px solid var(--line);background:#191c24;color:var(--fg);
  border-radius:12px;padding:14px 16px;font:600 15px/1 inherit;cursor:pointer;touch-action:manipulation;user-select:none}
button:active,.btn:active{transform:translateY(1px);background:#222633}
button[disabled]{opacity:.45}
input[type=text],input[type=password]{width:100%;background:#0d0f14;border:1px solid var(--line);color:var(--fg);
  border-radius:12px;padding:14px 15px;font:500 16px/1 inherit}
.err{color:#fda4a4;font-size:13.5px;margin-top:10px}
.foot{margin-top:28px;color:#5c6270;font-size:12px}
`

/* ------------------------------------------------------------- landing */

export interface LandingVars {
  version: string
  deviceName: string
  addresses: string[]
  port: number
  remoteMedia: boolean
  apiEnabled: boolean
}

const LANDING = String.raw`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>AutoSermon</title><style>__CSS__</style></head><body><div class="wrap">
<div class="brand"><span class="dot"></span><h1>AutoSermon</h1></div>
<p>__DEVICE__ &middot; v__VERSION__</p>
<h2>Open</h2>
<a class="card" href="/display"><div class="t">Audience display</div><div class="s">Full-screen scripture, slides and timer. Put this on a laptop or TV browser.</div></a>
<a class="card" href="/remote"><div class="t">Remote control</div><div class="s">Timer, slide advance, clear and blackout from your phone.</div></a>
__MEDIA__
<h2>This machine</h2>
<div class="row">__ADDRESSES__</div>
__API__
<div class="foot">Local network only. Nothing here leaves your building.</div>
</div></body></html>`

export const landingPage = (v: LandingVars): string =>
  fill(LANDING, {
    CSS: SHELL_CSS,
    VERSION: escapeHtml(v.version),
    DEVICE: escapeHtml(v.deviceName),
    MEDIA: v.remoteMedia
      ? '<a class="card" href="/media"><div class="t">Upload media</div><div class="s">Drop images and video straight into the media library.</div></a>'
      : '<div class="card" style="opacity:.55"><div class="t">Upload media</div><div class="s">Turn on remote media in Settings &rsaquo; Network to enable this.</div></div>',
    ADDRESSES:
      v.addresses.length === 0
        ? '<span class="pill">no network interface found</span>'
        : v.addresses.map((a) => `<span class="pill">http://${escapeHtml(a)}:${v.port}</span>`).join(''),
    API: v.apiEnabled
      ? '<h2>Control API</h2><p>REST endpoints live under <code>/api/v1</code> and need the bearer token from Settings &rsaquo; Network.</p>'
      : ''
  })

/* ------------------------------------------------------------- display */

export interface DisplayVars {
  version: string
  display: Record<string, unknown>
}

const DISPLAY = String.raw`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>AutoSermon Display</title><style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;background:#000;overflow:hidden;cursor:none;
  font:600 16px/1.2 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;
  -webkit-font-smoothing:antialiased}
#stage{position:absolute;left:50%;top:50%;width:1920px;height:1080px;transform-origin:50% 50%;overflow:hidden;background:#000}
.scene{position:absolute;inset:0;opacity:0;transform:none;transition:opacity 260ms ease,transform 260ms ease}
.bg{position:absolute;inset:0}
.bgv{position:absolute;inset:0;width:100%;height:100%}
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
#tbar{position:absolute;left:0;right:0;bottom:54px;text-align:center;opacity:0;transition:opacity 220ms ease;
  font:600 104px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#fff;text-shadow:0 4px 30px rgba(0,0,0,.7)}
#tbar.over{color:#f87171}
#net{position:fixed;left:16px;bottom:14px;display:flex;align-items:center;gap:8px;opacity:0;transition:opacity .35s ease;
  font:500 13px/1 ui-sans-serif,system-ui,sans-serif;color:#7c8291;pointer-events:none}
#net i{width:8px;height:8px;border-radius:50%;background:#f0a24b;display:block;animation:bl 1.2s steps(1,end) infinite}
/* Says why the page is black, in the same quiet corner as the connection
   note. A congregation never sees this — the screen is black because the
   output is off — but an operator checking the URL would otherwise have no
   way to tell this apart from a broken page. */
#offair{position:fixed;right:16px;bottom:14px;opacity:0;transition:opacity .35s ease;
  font:500 13px/1 ui-sans-serif,system-ui,sans-serif;color:#5c6270;pointer-events:none}
</style></head><body>
<div id="stage"><div id="medial"></div><div class="scene" id="s0"></div><div class="scene" id="s1"></div><div id="tbar"></div><div id="black"></div></div>
<div id="net"><i></i><span>reconnecting</span></div>
<div id="offair"><span></span></div>
<script>
(function(){
'use strict';
var CFG=__CFG__;
var W=1920,H=1080;
var stage=document.getElementById('stage');
var scenes=[document.getElementById('s0'),document.getElementById('s1')];
var cur=0;
var black=document.getElementById('black');
var tbar=document.getElementById('tbar');
var net=document.getElementById('net');
var disp=(CFG&&CFG.display)||{};
var prog=null,tmr=null,lastKey='@',clearTimer=0;
var tBase=0,tAt=0,tRun=false;

function scale(){
  var s=Math.min(window.innerWidth/W,window.innerHeight/H);
  stage.style.transform='translate(-50%,-50%) scale('+s+')';
}
window.addEventListener('resize',scale);
window.addEventListener('orientationchange',scale);
scale();

function num(v,d){return (typeof v==='number'&&isFinite(v))?v:d}
function esc(v){
  return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function css(v){return String(v==null?'':v).replace(/[<>;{}"]/g,'')}
function ff(v){
  var n=String(v==null?'':v).replace(/[^0-9A-Za-z ._-]/g,'');
  return (n?'"'+n+'",':'')+'ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
}
function fitOf(f){return f==='contain'?'contain':(f==='fill'?'fill':'cover')}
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
  if(b.type==='image'&&b.assetId)
    return 'background-image:url('+asset(b.assetId)+');background-size:'+fitOf(b.fit)+';background-position:center;background-repeat:no-repeat;background-color:#000';
  if(b.type==='video')return 'background:#000';
  return 'background:'+(css(b.value)||'#000');
}
var VA={top:'flex-start',middle:'center',bottom:'flex-end'};
var AL={left:1,center:1,right:1,justify:1};
var TT={none:1,uppercase:1,lowercase:1,capitalize:1};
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
  o+='letter-spacing:'+num(st.letterSpacing,0)+'px;';
  o+='text-transform:'+(TT[st.textTransform]?st.textTransform:'none')+';';
  o+='padding:'+Math.max(0,num(st.padding,0))+'px;';
  if(st.boxBackground)o+='background:'+css(st.boxBackground)+';border-radius:14px;';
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
  var col=css((l.style&&l.style.highlightColor)||'#8b9cf5')||'#8b9cf5';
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

function fitMeta(st){
  var fs=st&&st.fontSize;
  var mode=(st&&st.autofit)||'shrink';
  if(fs==null)return {fit:true,max:mode==='off'?96:260,start:96};
  if(mode==='off')return {fit:false,max:fs,start:fs};
  return {fit:true,max:mode==='both'?Math.max(fs,fs*2.2):fs,start:fs};
}
function layer(l){
  if(!l||l.visible===false)return '';
  var b=box(l),h='';
  if(l.kind==='text'){
    var m=fitMeta(l.style);
    return '<div class="ly" style="'+b+'"><div class="tx'+(m.fit?' fitme':'')+'" data-max="'+m.max+
      '" style="'+tCss(l.style)+'font-size:'+m.start+'px">'+textBody(l)+'</div></div>';
  }
  if(l.kind==='timer'){
    var mt=fitMeta(l.style);
    return '<div class="ly" style="'+b+'"><div class="tx timerly" data-fmt="'+(l.format==='hms'?'hms':'ms')+
      '" data-hide="'+(l.hideWhenInactive?'1':'0')+'" data-end="'+(l.onEnd==='hide'?'hide':'zero')+
      '" data-over="'+(l.onOverrun==='blink'?'blink':'color')+'" style="'+tCss(l.style)+'font-size:'+mt.max+'px">--:--</div></div>';
  }
  if(l.kind==='shape'){
    var s='background:'+(css(l.fill)||'#ffffff')+';';
    if(l.stroke&&num(l.stroke.width,0)>0)s+='border:'+num(l.stroke.width,0)+'px solid '+(css(l.stroke.color)||'#000')+';';
    if(l.shape==='circle'||l.shape==='ellipse')s+='border-radius:50%;';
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
    return '<div class="ly" style="'+b+'border-radius:'+Math.max(0,num(l.radius,0))+'px"><img src="'+esc(u)+
      '" alt="" style="width:100%;height:100%;object-fit:'+fitOf(l.fit)+'"></div>';
  }
  if(l.kind==='video'){
    var vu=src(l);
    if(!vu)return '';
    return '<div class="ly" style="'+b+'border-radius:'+Math.max(0,num(l.radius,0))+'px"><video src="'+esc(vu)+
      '" style="width:100%;height:100%;object-fit:'+fitOf(l.fit)+'"'+(l.autoplay===false?'':' autoplay')+
      (l.loop?' loop':'')+(l.muted===false?'':' muted')+' playsinline></video></div>';
  }
  if(l.kind==='html'){
    h='<div class="ly" style="'+b+'">';
    if(l.css)h+='<style>'+String(l.css).split('</').join('')+'</style>';
    return h+String(l.html==null?'':l.html)+'</div>';
  }
  return '';
}
function slideHtml(s){
  if(!s)return '';
  var bg=s.background||{},h='<div class="bg" style="'+bgCss(bg)+'"></div>';
  if(bg.type==='video'&&bg.assetId)
    h+='<video class="bgv" style="object-fit:'+fitOf(bg.fit)+'" src="'+asset(bg.assetId)+'"'+
      (bg.autoplay===false?'':' autoplay')+(bg.loop===false?'':' loop')+' muted playsinline></video>';
  var dim=num(bg.dim,0);
  if(dim>0)h+='<div class="dim" style="opacity:'+Math.min(1,dim)+'"></div>';
  var ls=s.layers||[];
  for(var i=0;i<ls.length;i++)h+=layer(ls[i]);
  return h;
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
  if(!body)body=esc(c.ref||'');
  var tr=(disp.showTranslationName!==false&&c.translation)?'<span class="tr">'+esc(c.translation)+'</span>':'';
  var sbg=(disp.scriptureFill==='none')?'':'<div class="bg" style="background:#000"></div>';
  return sbg+'<div class="script"><div class="vwrap">'+
    '<div class="verses fitme" data-max="118">'+body+'</div></div>'+
    '<div class="ref">'+esc(c.ref||'')+tr+'</div></div>';
}
function noteHtml(n){
  n=n||{};
  var kind=disp.showNoteType?'<span class="notek">'+esc(n.type||'note')+'</span>':'';
  return '<div class="note">'+kind+'<div class="notet fitme" data-max="82">'+esc(n.text||'')+'</div></div>';
}
function messageHtml(t){
  /* No fill: the projector paints no background for a message either, and the
     two surfaces have to agree or the same service looks different in the
     room and in a browser. */
  return '<div class="msg"><div class="msgt fitme" data-max="190">'+
    esc(t||'').split('\n').join('<br>')+'</div></div>';
}
/*
 * Paints the media layer, and only rebuilds it when the asset changes.
 *
 * The key is the asset alone rather than the whole object, so adjusting the
 * fit or the dim restyles the element instead of reloading the clip.
 */
var mediaKey=null;
function applyMedia(st){
  var m=(st&&st.live&&!st.blackout)?st.media:null;
  var el=document.getElementById('medial');
  if(!el)return;
  var key=m?[m.type,m.assetId||m.value,m.fit,m.dim].join('|'):'';
  if(key===mediaKey)return;
  mediaKey=key;
  if(!m||m.type==='none'){el.innerHTML='';el.style.cssText='';return;}
  if(m.type==='video'){
    var src=m.assetId?asset(m.assetId):css(m.value);
    el.style.cssText='';
    el.innerHTML='<video src="'+src+'" autoplay '+(m.loop===false?'':'loop ')+
      (m.muted===false?'':'muted ')+'playsinline style="object-fit:'+fitOf(m.fit)+'"></video>'+
      (m.dim>0?'<div class="dim" style="background:rgba(0,0,0,'+Number(m.dim)+')"></div>':'');
    return;
  }
  el.innerHTML=(m.dim>0?'<div class="dim" style="background:rgba(0,0,0,'+Number(m.dim)+')"></div>':'');
  el.style.cssText=bgCss(m);
}
function sceneHtml(st){
  if(!st||!st.live||st.blackout||!st.content)return '';
  var c=st.content;
  if(c.type==='slide')return slideHtml(c.slide);
  if(c.type==='scripture')return scriptureHtml(c);
  if(c.type==='note')return noteHtml(c.note);
  if(c.type==='message')return messageHtml(c.text);
  return '';
}

/* ------------------------------------------------------------ autofit */

function fitOne(n){
  var p=n.parentNode;
  if(!p)return;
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

/* ------------------------------------------------------------ present */

function apply(st){
  prog=st;
  var dark=!st||!st.live||st.blackout;
  black.style.opacity=dark?'1':'0';
  var off=document.getElementById('offair');
  if(off){
    var why=!st?'':(!st.live?'Output is off':(st.blackout?'Blacked out':''));
    off.firstChild.textContent=why+(why&&disp.mirroring?' · '+disp.mirroring:'');
    off.style.opacity=why?'1':'0';
  }
  // The media layer is independent of the crossfade, so it is applied on
  // every state — a media change with no slide change must still land.
  applyMedia(st);
  var key=st?JSON.stringify([st.content,st.live,st.blackout]):'null';
  if(key===lastKey){paintTimer();return}
  lastKey=key;
  var tr=(st&&st.transition)||{};
  var kind=tr.kind||'fade';
  var dur=(kind!=='none')?Math.max(0,num(tr.duration,240)):0;
  var from=kind==='slide'?'translateX(6%)':(kind==='zoom'?'scale(1.06)':'none');
  var back=1-cur;
  scenes[back].style.transitionDuration=dur+'ms';
  scenes[cur].style.transitionDuration=dur+'ms';
  scenes[back].innerHTML=sceneHtml(st);
  fitAll(scenes[back]);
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
function fmt(sec,mode){
  var neg=sec<0,s=Math.abs(Math.floor(sec+(neg?-0.0001:0)));
  var h=Math.floor(s/3600),m=Math.floor(s/60)%60,x=s%60;
  var body=(mode==='hms'||h>0)?(p2(h)+':'+p2(m)+':'+p2(x)):(Math.floor(s/60)+':'+p2(x));
  return (neg?'-':'')+body;
}
function remaining(){
  if(!tmr)return null;
  return tRun?tBase-(Date.now()-tAt)/1000:tBase;
}
function paintTimer(){
  var rem=remaining();
  var visible=!!(prog&&prog.live&&!prog.blackout&&prog.showTimer&&tmr&&!tmr.hidden&&rem!==null);
  tbar.style.opacity=visible?'1':'0';
  if(visible){
    tbar.textContent=fmt(rem,'auto');
    if(rem<0)tbar.classList.add('over');else tbar.classList.remove('over');
  }
  var ns=scenes[cur].querySelectorAll('.timerly');
  for(var i=0;i<ns.length;i++){
    var n=ns[i];
    if(rem===null||(n.getAttribute('data-hide')==='1'&&(!tmr||(!tRun&&tBase===0)))){n.style.visibility='hidden';continue}
    n.style.visibility='visible';
    var over=rem<0;
    if(over&&n.getAttribute('data-end')==='hide'){n.style.visibility='hidden';continue}
    n.textContent=fmt(over&&n.getAttribute('data-end')==='zero'&&!allowOver()?0:rem,n.getAttribute('data-fmt'));
    if(over&&allowOver()){
      if(n.getAttribute('data-over')==='blink')n.classList.add('blink');
      else n.style.color='#f87171';
    }else{n.classList.remove('blink')}
  }
}
function allowOver(){return !!(tmr&&tmr.allowOverrun)}
function setTimer(t){
  if(!t)return;
  tmr=t;
  tBase=num(t.remaining,0);
  tAt=Date.now();
  tRun=!!t.running;
  paintTimer();
}
window.setInterval(paintTimer,200);

/* ------------------------------------------------------------- socket */

var ws=null,tries=0,backoff=600,retryId=0;
function connect(){
  var url=(location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws';
  try{ws=new WebSocket(url)}catch(e){schedule();return}
  ws.onopen=function(){
    tries=0;backoff=600;net.style.opacity='0';
    try{ws.send('{"sub":["program","timer"]}')}catch(e){}
  };
  ws.onmessage=function(ev){
    var m=null;
    try{m=JSON.parse(ev.data)}catch(e){return}
    if(!m||!m.ch)return;
    var d=m.data||{};
    if(m.ch==='hello'){if(d.display)disp=d.display;return}
    if(m.ch==='program'){if(d.display)disp=d.display;lastKey='@';apply(d.state||null);return}
    if(m.ch==='timer'){setTimer(d.state||d);return}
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
</script></body></html>`

export const displayPage = (v: DisplayVars): string =>
  fill(DISPLAY, { CFG: embed({ version: v.version, display: v.display }) })

/* -------------------------------------------------------------- remote */

export interface RemoteVars {
  version: string
  token: string
  deviceName: string
}

const REMOTE = String.raw`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#08090c"><title>AutoSermon Remote</title><style>__CSS__
body{max-width:520px;margin:0 auto}
.head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}
.live{display:flex;align-items:center;gap:7px;font-size:12.5px;color:var(--mut)}
.live i{width:9px;height:9px;border-radius:50%;background:#4b5160;display:block}
.live.on i{background:var(--ok);box-shadow:0 0 10px rgba(34,197,94,.7)}
.clock{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 16px;text-align:center;margin-bottom:12px}
.clock .v{font:600 46px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:-.02em}
.clock .v.over{color:#f87171}
.clock .n{color:var(--mut);font-size:12.5px;margin-top:7px;min-height:1.2em}
.grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:12px}
.grid.two{grid-template-columns:1fr 1fr}
.grid button{padding:17px 8px;font-size:14.5px}
.big{padding:24px 8px !important;font-size:17px !important}
.on{background:#2a1b12;border-color:#8a5a2e;color:#f0a24b}
.now{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:13px 15px;margin-bottom:12px;
  font-size:14px;min-height:52px;display:flex;flex-direction:column;justify-content:center}
.now .k{font-size:11px;letter-spacing:.09em;text-transform:uppercase;color:var(--mut)}
.now .b{margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#toast{position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom));transform:translateX(-50%);
  background:#2a1216;border:1px solid #7f2a30;color:#fecaca;border-radius:12px;padding:10px 14px;font-size:13.5px;
  opacity:0;transition:opacity .25s ease;pointer-events:none;max-width:90vw}
#toast.show{opacity:1}
</style></head><body>
<div class="head"><div class="brand"><span class="dot"></span><strong>Remote</strong></div>
<div class="live" id="live"><i></i><span id="livet">connecting</span></div></div>
<div class="clock"><div class="v" id="tv">--:--</div><div class="n" id="tn">timer idle</div></div>
<div class="grid"><button id="tstart">Start</button><button id="tpause">Pause</button><button id="treset">Reset</button></div>
<div class="now"><div class="k">On screen</div><div class="b" id="now">nothing</div></div>
<div class="grid two"><button class="big" id="prev">&#8592; Previous</button><button class="big" id="next">Next &#8594;</button></div>
<div class="grid two"><button id="clear">Clear output</button><button id="black">Blackout</button></div>
<div class="foot">__DEVICE__ &middot; v__VERSION__ &middot; <a href="/">all pages</a></div>
<div id="toast"></div>
<script>
(function(){
'use strict';
var TOKEN=__TOKEN__;
var tv=document.getElementById('tv'),tn=document.getElementById('tn'),now=document.getElementById('now');
var live=document.getElementById('live'),livet=document.getElementById('livet'),toast=document.getElementById('toast');
var blackBtn=document.getElementById('black');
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
    return r.json().catch(function(){return {}}).then(function(j){
      if(!r.ok)throw new Error((j&&j.error)||('HTTP '+r.status));
      return j;
    });
  }).catch(function(e){say(String(e&&e.message||e))});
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
tap('black',function(){post('/output/blackout',{on:!(prog&&prog.blackout)})});

function p2(n){return (n<10?'0':'')+n}
function fmt(sec){
  var neg=sec<0,s=Math.abs(Math.floor(sec+(neg?-0.0001:0)));
  var h=Math.floor(s/3600),m=Math.floor(s/60)%60,x=s%60;
  return (neg?'-':'')+(h>0?(p2(h)+':'+p2(m)+':'+p2(x)):(Math.floor(s/60)+':'+p2(x)));
}
function paint(){
  if(tmr){
    var rem=tRun?tBase-(Date.now()-tAt)/1000:tBase;
    tv.textContent=fmt(rem);
    if(rem<0)tv.classList.add('over');else tv.classList.remove('over');
    tn.textContent=(tRun?'running':'paused')+' · '+(tmr.mode==='countto'?('to '+(tmr.targetTime||'--:--')):(Math.round((tmr.duration||0)/60)+' min'));
  }
  if(prog){
    var c=prog.content,label='nothing';
    if(c&&c.type==='slide')label='Slide '+((c.slideIndex||0)+1)+(c.slide&&c.slide.title?(' · '+c.slide.title):'');
    else if(c&&c.type==='scripture')label=(c.ref||'Scripture')+' '+(c.translation||'');
    else if(c&&c.type==='message')label=String(c.text||'').slice(0,80);
    else if(c&&c.type==='note')label=String((c.note&&c.note.text)||'Note').slice(0,80);
    if(prog.blackout)label='BLACKOUT · '+label;
    if(!prog.live)label='output off · '+label;
    now.textContent=label;
    if(prog.blackout)blackBtn.classList.add('on');else blackBtn.classList.remove('on');
  }
}
window.setInterval(paint,250);

var ws=null,backoff=600,retryId=0;
function connect(){
  try{ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws')}catch(e){again();return}
  ws.onopen=function(){
    backoff=600;live.classList.add('on');livet.textContent='connected';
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
  ws.onclose=function(){live.classList.remove('on');livet.textContent='reconnecting';again()};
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
</script></body></html>`

export const remotePage = (v: RemoteVars): string =>
  fill(REMOTE, {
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
}

const MEDIA = String.raw`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#08090c"><title>AutoSermon Media</title><style>__CSS__
body{max-width:560px;margin:0 auto}
#drop{border:1.5px dashed #333a4a;border-radius:16px;padding:30px 18px;text-align:center;background:var(--card);margin:14px 0}
#drop.hot{border-color:var(--acc);background:#171310}
#drop .h{font-weight:600;font-size:16px}
#drop .s{color:var(--mut);font-size:13px;margin-top:5px}
#pick{display:none}
.file{display:flex;align-items:center;gap:10px;background:var(--card);border:1px solid var(--line);
  border-radius:12px;padding:11px 13px;margin-bottom:8px;font-size:13.5px}
.file .n{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.file .p{color:var(--mut);font-variant-numeric:tabular-nums;font-size:12.5px;flex:none}
.file.ok{border-color:#1f6b3f}
.file.bad{border-color:#7f2a30}
.bar{height:3px;background:#232733;border-radius:3px;overflow:hidden;margin-top:7px}
.bar i{display:block;height:100%;background:var(--acc);width:0;transition:width .18s linear}
</style></head><body>
<div class="brand"><span class="dot"></span><h1>Upload media</h1></div>
<p>Files land straight in the AutoSermon media library on this machine. Up to __MAXTEXT__ per file.</p>
<div id="drop"><div class="h">Tap to choose files</div><div class="s">or drag them here &middot; __ACCEPT__</div></div>
<input id="pick" type="file" multiple accept="__ACCEPTATTR__">
<div id="list"></div>
<div class="foot">v__VERSION__ &middot; <a href="/">all pages</a></div>
<script>
(function(){
'use strict';
var MAX=__MAX__;
var drop=document.getElementById('drop'),pick=document.getElementById('pick'),list=document.getElementById('list');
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
  if(!n)return '0 B';
  var u=['B','KB','MB','GB'],i=Math.min(3,Math.floor(Math.log(n)/Math.log(1024)));
  return (n/Math.pow(1024,i)).toFixed(i?1:0)+' '+u[i];
}
function row(name){
  var d=document.createElement('div');
  d.className='file';
  d.innerHTML='<div class="n"></div><div class="p">0%</div>';
  d.firstChild.textContent=name;
  var bar=document.createElement('div');
  bar.className='bar';
  bar.innerHTML='<i></i>';
  var wrap=document.createElement('div');
  wrap.style.marginBottom='8px';
  wrap.appendChild(d);
  wrap.appendChild(bar);
  list.insertBefore(wrap,list.firstChild);
  return {box:d,pct:d.lastChild,fill:bar.firstChild};
}
function send(files){
  var i;
  for(i=0;i<files.length;i++)one(files[i]);
}
function one(file){
  var r=row(file.name+'  ·  '+human(file.size));
  if(file.size>MAX){r.box.className='file bad';r.pct.textContent='too big';return}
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
      r.box.className='file ok';r.pct.textContent='added';r.fill.style.width='100%';
    }else{
      r.box.className='file bad';
      r.pct.textContent=(j&&j.error)||('failed ('+xhr.status+')');
      if(xhr.status===401)window.location.reload();
    }
  };
  xhr.onerror=function(){r.box.className='file bad';r.pct.textContent='network error'};
  xhr.send(fd);
}
})();
</script></body></html>`

export const mediaPage = (v: MediaVars): string =>
  fill(MEDIA, {
    CSS: SHELL_CSS,
    MAX: String(v.maxBytes),
    MAXTEXT: `${Math.round(v.maxBytes / (1024 * 1024))} MB`,
    ACCEPT: escapeHtml(v.accept),
    ACCEPTATTR: 'image/*,video/*,audio/*',
    VERSION: escapeHtml(v.version)
  })

/* ----------------------------------------------------------- media pin */

const PIN = String.raw`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#08090c"><title>AutoSermon Media</title><style>__CSS__
body{max-width:400px;margin:0 auto}
form{margin-top:18px}
button{width:100%;margin-top:12px;padding:16px}
</style></head><body>
<div class="brand"><span class="dot"></span><h1>Media upload</h1></div>
<p>Enter the upload PIN from Settings &rsaquo; Network on the AutoSermon machine.</p>
<form method="post" action="/media/pin">
<input type="password" name="pin" inputmode="numeric" autocomplete="one-time-code" placeholder="PIN" autofocus>
<button type="submit">Unlock</button>
</form>
__ERROR__
<div class="foot"><a href="/">all pages</a></div>
</body></html>`

export const pinPage = (error?: string): string =>
  fill(PIN, { CSS: SHELL_CSS, ERROR: error ? `<div class="err">${escapeHtml(error)}</div>` : '' })

/* --------------------------------------------------------------- error */

const ERROR = String.raw`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AutoSermon</title><style>__CSS__body{display:flex;align-items:center;justify-content:center;min-height:100vh}</style>
</head><body><div class="wrap" style="text-align:center">
<div class="brand" style="justify-content:center"><span class="dot"></span><h1>__CODE__</h1></div>
<p>__MESSAGE__</p><p style="margin-top:16px"><a class="pill" href="/">Back to the start page</a></p>
</div></body></html>`

export const errorPage = (code: number, message: string): string =>
  fill(ERROR, { CSS: SHELL_CSS, CODE: String(code), MESSAGE: escapeHtml(message) })
