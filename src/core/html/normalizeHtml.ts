import type { SecurityMode, SemanticCoverMeta } from '../types';

const MAX_SEARCH_TEXT_LENGTH = 100_000;
const EXCERPT_LENGTH = 220;

const COMPATIBLE_CSP =
  "default-src 'self' https: http: data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https: http: data: blob:; style-src 'self' 'unsafe-inline' https: http: data: blob:; img-src 'self' https: http: data: blob:; font-src 'self' https: http: data: blob:; media-src 'self' https: http: data: blob:; frame-src https: http: data: blob:; child-src https: http: data: blob:; worker-src blob: 'self'; connect-src https: http: ws: wss: data: blob:; object-src 'none'; base-uri https: http: 'self';";

const STRICT_OFFLINE_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:; style-src 'unsafe-inline' data: blob: 'self'; img-src 'self' data: blob:; font-src 'self' data: blob:; media-src 'self' data: blob:; worker-src blob: 'self'; connect-src 'none'; form-action 'none'; base-uri 'none';";

const FRAGMENT_BASE_STYLE = `<style data-hv-base>
*,*::before,*::after{box-sizing:border-box}
body{margin:0;padding:16px;line-height:1.65;word-break:break-word;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#18181b;background:#ffffff}
img,svg,canvas,video{max-width:100%;height:auto}
pre{overflow-x:auto;padding:12px;border-radius:8px;background:#f4f4f5}
table{max-width:100%;display:block;overflow-x:auto;border-collapse:collapse}
th,td{border:1px solid #e4e4e7;padding:6px 10px}
</style>`;

const SVG_WRAP_STYLE = `<style data-hv-base>
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;min-height:100vh;width:100%;display:flex;align-items:center;justify-content:center;padding:16px;background:#ffffff}
svg{max-width:100%;height:auto;max-height:92vh}
</style>`;

const SANDBOX_SHIM_SCRIPT = `<script data-hv-shim>
(function(){
  function makeMemoryStorage(){
    var store=Object.create(null);
    return {
      get length(){return Object.keys(store).length;},
      clear:function(){store=Object.create(null);},
      getItem:function(k){return Object.prototype.hasOwnProperty.call(store,String(k))?store[String(k)]:null;},
      setItem:function(k,v){store[String(k)]=String(v);},
      removeItem:function(k){delete store[String(k)];},
      key:function(i){var keys=Object.keys(store);return keys[i]||null;}
    };
  }
  ['localStorage','sessionStorage'].forEach(function(name){
    try{var s=window[name];if(!s)throw 0;var t='__hv__';s.setItem(t,'1');s.removeItem(t);}
    catch(e){try{Object.defineProperty(window,name,{configurable:true,value:makeMemoryStorage()});}catch(_){}}
  });
  try{
    var _ck=document.cookie;
    document.cookie='__hv_t=1';
    document.cookie='__hv_t=;max-age=0';
    void _ck;
  }catch(e){
    var jar=Object.create(null);
    try{
      Object.defineProperty(document,'cookie',{
        configurable:true,
        get:function(){return Object.keys(jar).map(function(k){return k+'='+jar[k];}).join('; ');},
        set:function(v){
          var pair=String(v).split(';')[0]||'';
          var eq=pair.indexOf('=');
          if(eq>0){
            var k=pair.slice(0,eq).trim();
            var val=pair.slice(eq+1).trim();
            if(/max-age\\s*=\\s*0/i.test(String(v)))delete jar[k];
            else jar[k]=val;
          }
        }
      });
    }catch(_){}
  }
  ['pushState','replaceState'].forEach(function(fn){
    try{
      var orig=history[fn];
      if(typeof orig==='function'){
        history[fn]=function(){
          try{return orig.apply(this,arguments);}catch(_){return undefined;}
        };
      }
    }catch(_){}
  });
  function forwardLink(raw){
    if(!raw||raw.charAt(0)==='#')return false;
    if(/^(?:https?:)?\\/\\//i.test(raw)){
      var href=raw.indexOf('//')===0?'https:'+raw:raw;
      try{window.parent.postMessage({type:'hv:link-click',href:href},'*');}catch(_){}
      return true;
    }
    return false;
  }
  try{
    var origOpen=window.open;
    window.open=function(url){
      if(typeof url==='string'&&forwardLink(url))return null;
      try{return origOpen?origOpen.apply(window,arguments):null;}catch(_){return null;}
    };
  }catch(_){}
  function fallbackCopy(text){
    try{window.parent.postMessage({type:'hv:copy-text',text:String(text)},'*');}catch(_){}
    try{
      var ta=document.createElement('textarea');
      ta.value=String(text);
      ta.setAttribute('readonly','');
      ta.style.position='fixed';
      ta.style.opacity='0';
      ta.style.pointerEvents='none';
      (document.body||document.documentElement).appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.parentNode&&ta.parentNode.removeChild(ta);
    }catch(_){}
  }
  try{
    var nav=window.navigator;
    if(nav){
      var cb=nav.clipboard;
      if(cb&&typeof cb.writeText==='function'){
        var origWrite=cb.writeText.bind(cb);
        cb.writeText=function(text){
          return origWrite(text).catch(function(){fallbackCopy(text);});
        };
      }else{
        Object.defineProperty(nav,'clipboard',{
          configurable:true,
          value:{writeText:function(text){fallbackCopy(text);return Promise.resolve();}}
        });
      }
    }
  }catch(_){}
  document.addEventListener('click',function(ev){
    var el=ev.target;
    while(el&&el.tagName!=='A'){el=el.parentElement;}
    if(!el)return;
    var raw=el.getAttribute('href')||'';
    if(forwardLink(raw))ev.preventDefault();
  },true);
  var cspBlockedCount=0,cspTimer=null;
  document.addEventListener('securitypolicyviolation',function(){
    cspBlockedCount++;
    if(cspTimer)return;
    cspTimer=setTimeout(function(){
      cspTimer=null;
      try{window.parent.postMessage({type:'hv:csp-blocked',count:cspBlockedCount},'*');}catch(_){}
    },250);
  });
  var findMarks=[],findIdx=-1,lastFindQuery='';
  function clearFind(){
    var parents=[];
    for(var i=0;i<findMarks.length;i++){
      var m=findMarks[i],p=m.parentNode;
      if(p){
        p.replaceChild(document.createTextNode(m.textContent||''),m);
        if(parents.indexOf(p)===-1)parents.push(p);
      }
    }
    for(var j=0;j<parents.length;j++){try{parents[j].normalize();}catch(_){}}
    findMarks=[];findIdx=-1;
  }
  function highlightFind(q){
    clearFind();
    var needle=String(q||'').toLowerCase();
    if(!needle||!document.body)return;
    var walker=document.createTreeWalker(document.body,4);
    var nodes=[],n;
    while((n=walker.nextNode())){
      var p=n.parentElement;
      if(!p||p.namespaceURI!=='http://www.w3.org/1999/xhtml')continue;
      var tag=p.tagName;
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='NOSCRIPT'||tag==='TEXTAREA')continue;
      if(n.nodeValue&&n.nodeValue.toLowerCase().indexOf(needle)!==-1)nodes.push(n);
    }
    var limit=300;
    for(var i=0;i<nodes.length&&findMarks.length<limit;i++){
      var node=nodes[i],txt=node.nodeValue||'',low=txt.toLowerCase(),pos=0,idx;
      var frag=document.createDocumentFragment(),changed=false;
      while((idx=low.indexOf(needle,pos))!==-1&&findMarks.length<limit){
        if(idx>pos)frag.appendChild(document.createTextNode(txt.slice(pos,idx)));
        var mark=document.createElement('mark');
        mark.setAttribute('data-hv-find','1');
        mark.style.cssText='background:#fde68a;color:#111;border-radius:2px;padding:0 1px';
        mark.textContent=txt.slice(idx,idx+needle.length);
        frag.appendChild(mark);
        findMarks.push(mark);
        pos=idx+needle.length;
        changed=true;
      }
      if(changed){
        if(pos<txt.length)frag.appendChild(document.createTextNode(txt.slice(pos)));
        node.parentNode&&node.parentNode.replaceChild(frag,node);
      }
    }
  }
  var curZoom=1;
  window.addEventListener('message',function(ev){
    if(ev.source!==window.parent)return;
    var d=ev.data;
    if(!d||typeof d!=='object')return;
    if(d.type==='hv:set-zoom'&&typeof d.zoom==='number'&&isFinite(d.zoom)){
      var z=Math.max(0.5,Math.min(3.5,d.zoom));
      curZoom=z;
      document.documentElement.style.zoom=String(z);
      return;
    }
    if(d.type==='hv:set-night-filter'){
      var existing=document.querySelector('style[data-hv-night]');
      if(d.enabled){
        if(!existing){
          var st=document.createElement('style');
          st.setAttribute('data-hv-night','1');
          st.textContent='html{filter:invert(.92) hue-rotate(180deg);background:#111}img,video,canvas,svg{filter:invert(1) hue-rotate(180deg)}';
          (document.head||document.documentElement).appendChild(st);
        }
      }else if(existing&&existing.parentNode){
        existing.parentNode.removeChild(existing);
      }
      return;
    }
    if(d.type==='hv:find'&&typeof d.query==='string'){
      var q=d.query.trim();
      var step=typeof d.step==='number'?d.step:0;
      if(!q){
        lastFindQuery='';
        clearFind();
        try{window.parent.postMessage({type:'hv:find-result',index:0,total:0},'*');}catch(_){}
        return;
      }
      if(q!==lastFindQuery||findMarks.length===0){
        lastFindQuery=q;
        highlightFind(q);
        findIdx=findMarks.length>0?0:-1;
      }else if(findMarks.length>0){
        findIdx=(findIdx+step)%findMarks.length;
        if(findIdx<0)findIdx+=findMarks.length;
      }
      for(var i=0;i<findMarks.length;i++){
        findMarks[i].style.background=i===findIdx?'#f59e0b':'#fde68a';
        findMarks[i].style.outline=i===findIdx?'2px solid #d97706':'none';
      }
      if(findIdx>=0&&findMarks[findIdx]){
        try{findMarks[findIdx].scrollIntoView({block:'center',behavior:'smooth'});}catch(_){
          try{findMarks[findIdx].scrollIntoView();}catch(__){}
        }
      }
      try{window.parent.postMessage({type:'hv:find-result',index:findIdx>=0?findIdx+1:0,total:findMarks.length},'*');}catch(_){}
      return;
    }
    if(d.type==='hv:restore-scroll'&&typeof d.ratio==='number'&&isFinite(d.ratio)){
      var r=Math.max(0,Math.min(1,d.ratio));
      requestAnimationFrame(function(){
        var h=Math.max((document.documentElement&&document.documentElement.scrollHeight)||0,(document.body&&document.body.scrollHeight)||0);
        var max=Math.max(0,h-window.innerHeight);
        window.scrollTo(0,Math.round(r*max));
      });
    }
  });
  var pinchActive=false,pinchReady=false,pinchMoved=false;
  var pinchStartDist=0,pinchStartZoom=1,pinchStartMidX=0,pinchStartMidY=0;
  var pinchAnchorX=0,pinchAnchorY=0,pinchStartScrollX=0,pinchStartScrollY=0;
  var pinchPendingZoom=1,pinchPendingPanX=0,pinchPendingPanY=0,pinchRaf=null;
  function pinchDist(a,b){
    return Math.hypot((b.screenX||0)-(a.screenX||0),(b.screenY||0)-(a.screenY||0));
  }
  function initPinch(t0,t1){
    var d=pinchDist(t0,t1);
    if(d<10)return false;
    pinchStartDist=d;
    pinchStartZoom=curZoom;
    pinchStartMidX=((t0.screenX||0)+(t1.screenX||0))/2;
    pinchStartMidY=((t0.screenY||0)+(t1.screenY||0))/2;
    var vw=window.innerWidth||document.documentElement.clientWidth||360;
    var vh=window.innerHeight||document.documentElement.clientHeight||640;
    pinchAnchorX=Math.max(0,Math.min(vw,((t0.clientX||0)+(t1.clientX||0))/2));
    pinchAnchorY=Math.max(0,Math.min(vh,((t0.clientY||0)+(t1.clientY||0))/2));
    pinchStartScrollX=window.scrollX||document.documentElement.scrollLeft||0;
    pinchStartScrollY=window.scrollY||document.documentElement.scrollTop||0;
    pinchPendingZoom=curZoom;
    pinchPendingPanX=0;
    pinchPendingPanY=0;
    pinchReady=true;
    return true;
  }
  function commitPinchFrame(){
    pinchRaf=null;
    if(!pinchActive||!pinchReady)return;
    var nextZoom=pinchPendingZoom;
    var scaleRatio=nextZoom/Math.max(0.01,pinchStartZoom);
    curZoom=nextZoom;
    document.documentElement.style.zoom=String(nextZoom);
    var targetX=(pinchStartScrollX+pinchAnchorX)*scaleRatio-(pinchAnchorX+pinchPendingPanX);
    var targetY=(pinchStartScrollY+pinchAnchorY)*scaleRatio-(pinchAnchorY+pinchPendingPanY);
    try{window.scrollTo(Math.max(0,Math.round(targetX)),Math.max(0,Math.round(targetY)));}catch(_){}
    try{window.parent.postMessage({type:'hv:zoom-changed',zoom:nextZoom,gesturing:true},'*');}catch(_){}
  }
  function finishPinch(){
    if(!pinchActive)return;
    if(pinchRaf!==null){
      try{cancelAnimationFrame(pinchRaf);}catch(_){}
      if(pinchReady&&pinchMoved)commitPinchFrame();
      pinchRaf=null;
    }
    var hadMoved=pinchMoved;
    pinchActive=false;
    pinchReady=false;
    pinchMoved=false;
    if(hadMoved){
      try{window.parent.postMessage({type:'hv:zoom-changed',zoom:curZoom,gesturing:false},'*');}catch(_){}
    }
  }
  document.addEventListener('touchstart',function(ev){
    if(ev.touches&&ev.touches.length===2){
      pinchActive=true;
      pinchMoved=false;
      pinchReady=false;
      initPinch(ev.touches[0],ev.touches[1]);
    }else if(pinchActive){
      finishPinch();
    }
  },{passive:true});
  document.addEventListener('touchmove',function(ev){
    if(!ev.touches||ev.touches.length!==2)return;
    if(ev.cancelable)ev.preventDefault();
    if(!pinchActive){
      pinchActive=true;
      pinchMoved=false;
      pinchReady=false;
    }
    var t0=ev.touches[0],t1=ev.touches[1];
    if(!pinchReady&&!initPinch(t0,t1))return;
    var d=pinchDist(t0,t1);
    if(d<4)return;
    var nextZoom=Math.max(0.5,Math.min(3.5,pinchStartZoom*(d/pinchStartDist)));
    var midX=((t0.screenX||0)+(t1.screenX||0))/2;
    var midY=((t0.screenY||0)+(t1.screenY||0))/2;
    if(!pinchMoved&&Math.abs(d-pinchStartDist)<3&&Math.abs(nextZoom-pinchStartZoom)<0.005)return;
    pinchMoved=true;
    pinchPendingZoom=nextZoom;
    pinchPendingPanX=midX-pinchStartMidX;
    pinchPendingPanY=midY-pinchStartMidY;
    if(pinchRaf===null){
      pinchRaf=requestAnimationFrame(commitPinchFrame);
    }
  },{passive:false});
  document.addEventListener('touchend',function(ev){
    if(pinchActive&&(!ev.touches||ev.touches.length<2))finishPinch();
  },{passive:true});
  document.addEventListener('touchcancel',function(){
    if(pinchActive)finishPinch();
  },{passive:true});
  var scrollTimer=null;
  window.addEventListener('scroll',function(){
    if(scrollTimer)return;
    scrollTimer=setTimeout(function(){
      scrollTimer=null;
      var h=Math.max((document.documentElement&&document.documentElement.scrollHeight)||0,(document.body&&document.body.scrollHeight)||0);
      var max=Math.max(1,h-window.innerHeight);
      var ratio=Math.max(0,Math.min(1,window.scrollY/max));
      try{window.parent.postMessage({type:'hv:scroll',ratio:ratio},'*');}catch(_){}
    },200);
  },{passive:true});
})();
</script>`;

interface TagRange {
  start: number;
  end: number;
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiTagNameChar(code: number): boolean {
  return isAsciiAlpha(code) || (code >= 48 && code <= 57) || code === 45;
}

function startsWithIgnoreCase(src: string, pos: number, lowerLit: string): boolean {
  const len = lowerLit.length;
  if (pos + len > src.length) return false;
  for (let i = 0; i < len; i++) {
    let code = src.charCodeAt(pos + i);
    if (code >= 65 && code <= 90) code += 32;
    if (code !== lowerLit.charCodeAt(i)) return false;
  }
  return true;
}

function equalsIgnoreCase(src: string, start: number, end: number, lowerTarget: string): boolean {
  const len = end - start;
  if (len !== lowerTarget.length) return false;
  for (let i = 0; i < len; i++) {
    let code = src.charCodeAt(start + i);
    if (code >= 65 && code <= 90) code += 32;
    if (code !== lowerTarget.charCodeAt(i)) return false;
  }
  return true;
}

/** Zero-allocation tag closing scanner respecting single/double quoted attribute values. */
function scanTagEnd(html: string, start: number): number {
  let pos = start;
  const len = html.length;
  let quote = 0;
  while (pos < len) {
    const ch = html.charCodeAt(pos);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
    } else if (ch === 34 || ch === 39) {
      quote = ch;
    } else if (ch === 62) {
      return pos;
    }
    pos++;
  }
  return len - 1;
}

/** Zero-allocation search for closing </script> or </style> tag outside the head copy. */
function findClosingRawTagEnd(html: string, lowerTag: string, from: number): number {
  const len = html.length;
  let pos = from;
  while (pos < len) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) return len;
    if (
      lt + 2 + lowerTag.length <= len &&
      html.charCodeAt(lt + 1) === 47 &&
      startsWithIgnoreCase(html, lt + 2, lowerTag)
    ) {
      const after = html.charCodeAt(lt + 2 + lowerTag.length);
      if (
        Number.isNaN(after) ||
        after === 62 ||
        after === 32 ||
        after === 9 ||
        after === 10 ||
        after === 13 ||
        after === 47
      ) {
        const gt = html.indexOf('>', lt + 2 + lowerTag.length);
        return gt === -1 ? len : gt + 1;
      }
    }
    pos = lt + 1;
  }
  return len;
}

/**
 * Zero-allocation single-pass tag finder (no full-doc toLowerCase, no slice per tag).
 * Skips HTML comments, doctypes, <script>, <style>, and quoted attribute values (Neon P1 #7).
 */
function findRealTag(html: string, targetTag: string, startAt = 0, findClosing = false): TagRange | null {
  const target = targetTag.toLowerCase();
  const len = html.length;
  let i = startAt;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) return null;

    if (startsWithIgnoreCase(html, lt, '<!--')) {
      const endComment = html.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    if (startsWithIgnoreCase(html, lt, '<!doctype')) {
      const gt = html.indexOf('>', lt + 9);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    let p = lt + 1;
    const isClosing = p < len && html.charCodeAt(p) === 47;
    if (isClosing) p++;

    if (p >= len || !isAsciiAlpha(html.charCodeAt(p))) {
      i = lt + 1;
      continue;
    }

    const nameStart = p;
    p++;
    while (p < len && isAsciiTagNameChar(html.charCodeAt(p))) p++;
    const nameEnd = p;

    const gt = scanTagEnd(html, nameEnd);

    if (isClosing === findClosing && equalsIgnoreCase(html, nameStart, nameEnd, target)) {
      return { start: lt, end: gt + 1 };
    }

    if (!isClosing) {
      if (equalsIgnoreCase(html, nameStart, nameEnd, 'script')) {
        i = findClosingRawTagEnd(html, 'script', gt + 1);
        continue;
      }
      if (equalsIgnoreCase(html, nameStart, nameEnd, 'style')) {
        i = findClosingRawTagEnd(html, 'style', gt + 1);
        continue;
      }
    }

    i = gt + 1;
  }
  return null;
}

const VIEWPORT_NAME_ATTR_RE = /\sname\s*=\s*(?:"viewport"|'viewport'|viewport)(?=[\s/>]|$)/i;

/**
 * Gently relaxes zoom-locking directives (`user-scalable=no/0`, `maximum-scale<=1`)
 * on an existing `<meta name="viewport">` tag while preserving all other directives.
 */
function relaxViewportMetaTag(rawTag: string): string {
  const quotedMatch = /(^|\s)(content\s*=\s*)(["'])([\s\S]*?)\3/i.exec(rawTag);
  const unquotedMatch = quotedMatch ? null : /(^|\s)(content\s*=\s*)([^\s"'<>/]+)/i.exec(rawTag);
  const match = quotedMatch ?? unquotedMatch;
  if (!match) return rawTag;

  const leading = match[1];
  const prefix = match[2];
  const quote = quotedMatch ? quotedMatch[3] : '"';
  const originalContent = quotedMatch ? quotedMatch[4] : match[3];
  const parts = originalContent.split(/[,;]/);

  let changed = false;
  const kept: string[] = [];
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq !== -1) {
      const key = part.slice(0, eq).trim().toLowerCase();
      const val = part.slice(eq + 1).trim().toLowerCase();
      if (key === 'user-scalable' && (val === 'no' || val === '0' || val === 'false')) {
        changed = true;
        continue;
      }
      if (key === 'maximum-scale') {
        const num = Number.parseFloat(val);
        if (Number.isFinite(num) && num <= 1) {
          changed = true;
          continue;
        }
      }
    }
    kept.push(part);
  }

  if (!changed) return rawTag;
  const nextContent = kept.length > 0 ? kept.join(', ') : 'width=device-width, initial-scale=1.0';
  return (
    rawTag.slice(0, match.index) +
    `${leading}${prefix}${quote}${nextContent}${quote}` +
    rawTag.slice(match.index + match[0].length)
  );
}

/**
 * Detects and relaxes any real `<meta name="viewport">` tags within a leading HTML chunk
 * (for documents that contain `<html>` without an explicit `<head>`), skipping comments/scripts/styles.
 */
function relaxLeadingViewportMeta(chunk: string): { chunk: string; hasViewport: boolean } {
  const len = chunk.length;
  let i = 0;
  let out = '';
  let hasViewport = false;

  while (i < len) {
    const lt = chunk.indexOf('<', i);
    if (lt === -1) {
      out += chunk.slice(i);
      break;
    }
    out += chunk.slice(i, lt);

    if (startsWithIgnoreCase(chunk, lt, '<!--')) {
      const endComment = chunk.indexOf('-->', lt + 4);
      const next = endComment === -1 ? len : endComment + 3;
      out += chunk.slice(lt, next);
      i = next;
      continue;
    }

    let p = lt + 1;
    const isClosing = p < len && chunk.charCodeAt(p) === 47;
    if (isClosing) p++;

    if (p >= len || !isAsciiAlpha(chunk.charCodeAt(p))) {
      out += '<';
      i = lt + 1;
      continue;
    }

    const nameStart = p;
    p++;
    while (p < len && isAsciiTagNameChar(chunk.charCodeAt(p))) p++;
    const nameEnd = p;

    const gt = scanTagEnd(chunk, nameEnd);

    if (!isClosing) {
      if (equalsIgnoreCase(chunk, nameStart, nameEnd, 'meta')) {
        const rawTag = chunk.slice(lt, gt + 1);
        if (VIEWPORT_NAME_ATTR_RE.test(rawTag)) {
          hasViewport = true;
          out += relaxViewportMetaTag(rawTag);
          i = gt + 1;
          continue;
        }
      } else if (equalsIgnoreCase(chunk, nameStart, nameEnd, 'script')) {
        const next = findClosingRawTagEnd(chunk, 'script', gt + 1);
        out += chunk.slice(lt, next);
        i = next;
        continue;
      } else if (equalsIgnoreCase(chunk, nameStart, nameEnd, 'style')) {
        const next = findClosingRawTagEnd(chunk, 'style', gt + 1);
        out += chunk.slice(lt, next);
        i = next;
        continue;
      }
    }

    out += chunk.slice(lt, gt + 1);
    i = gt + 1;
  }

  return { chunk: hasViewport ? out : chunk, hasViewport };
}

/**
 * Rewrites legacy charset/content-type <meta> tags and relaxes/detects viewport <meta> strictly on
 * real HTML tags inside <head>, using zero-allocation character-code scanning.
 */
function processHeadInner(headChunk: string): { headBody: string; hasViewport: boolean } {
  const len = headChunk.length;
  let i = 0;
  let out = '';
  let hasViewport = false;

  while (i < len) {
    const lt = headChunk.indexOf('<', i);
    if (lt === -1) {
      out += headChunk.slice(i);
      break;
    }
    out += headChunk.slice(i, lt);

    if (startsWithIgnoreCase(headChunk, lt, '<!--')) {
      const endComment = headChunk.indexOf('-->', lt + 4);
      const next = endComment === -1 ? len : endComment + 3;
      out += headChunk.slice(lt, next);
      i = next;
      continue;
    }

    let p = lt + 1;
    const isClosing = p < len && headChunk.charCodeAt(p) === 47;
    if (isClosing) p++;

    if (p >= len || !isAsciiAlpha(headChunk.charCodeAt(p))) {
      out += '<';
      i = lt + 1;
      continue;
    }

    const nameStart = p;
    p++;
    while (p < len && isAsciiTagNameChar(headChunk.charCodeAt(p))) p++;
    const nameEnd = p;

    const gt = scanTagEnd(headChunk, nameEnd);

    if (!isClosing && equalsIgnoreCase(headChunk, nameStart, nameEnd, 'meta')) {
      const rawTag = headChunk.slice(lt, gt + 1);
      if (VIEWPORT_NAME_ATTR_RE.test(rawTag)) {
        hasViewport = true;
        out += relaxViewportMetaTag(rawTag);
        i = gt + 1;
        continue;
      }
      // Strip residual CSP meta (expired nonces from saved pages break scripts & shims)
      if (/http-equiv\s*=\s*["']?content-security-policy["']?(?:[\s/>]|$)/i.test(rawTag)) {
        i = gt + 1;
        continue;
      }
      // Neutralize auto-redirect refresh meta so offline pages never jump to blank error screens
      if (/http-equiv\s*=\s*["']?refresh["']?(?:[\s/>]|$)/i.test(rawTag)) {
        i = gt + 1;
        continue;
      }
      if (/charset\s*=\s*["']?[^"'\s>/]+["']?/i.test(rawTag)) {
        out += '<meta charset="UTF-8" />';
      } else if (/http-equiv\s*=\s*["']?content-type["']?/i.test(rawTag)) {
        out += '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />';
      } else {
        out += rawTag;
      }
      i = gt + 1;
      continue;
    }

    if (!isClosing) {
      if (equalsIgnoreCase(headChunk, nameStart, nameEnd, 'script')) {
        const next = findClosingRawTagEnd(headChunk, 'script', gt + 1);
        out += headChunk.slice(lt, next);
        i = next;
        continue;
      }
      if (equalsIgnoreCase(headChunk, nameStart, nameEnd, 'style')) {
        const next = findClosingRawTagEnd(headChunk, 'style', gt + 1);
        out += headChunk.slice(lt, next);
        i = next;
        continue;
      }
    }

    out += headChunk.slice(lt, gt + 1);
    i = gt + 1;
  }

  return { headBody: out, hasViewport };
}

function isStandaloneSvg(rawHtml: string): boolean {
  const len = rawHtml.length;
  let i = 0;
  while (i < len) {
    while (i < len && rawHtml.charCodeAt(i) <= 32) i++;
    if (startsWithIgnoreCase(rawHtml, i, '<?xml')) {
      const end = rawHtml.indexOf('?>', i + 5);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (startsWithIgnoreCase(rawHtml, i, '<!--')) {
      const end = rawHtml.indexOf('-->', i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (startsWithIgnoreCase(rawHtml, i, '<!doctype svg')) {
      const end = rawHtml.indexOf('>', i + 13);
      i = end === -1 ? len : end + 1;
      continue;
    }
    break;
  }
  if (!startsWithIgnoreCase(rawHtml, i, '<svg')) return false;
  const after = rawHtml.charCodeAt(i + 4);
  return after <= 32 || after === 62 || after === 47;
}

function hasDoctypeHtmlPrefix(rawHtml: string): boolean {
  const sampleEnd = Math.min(rawHtml.length, 2048);
  return /<!doctype\s+html\b/i.test(rawHtml.slice(0, sampleEnd));
}

function injectIntoHtml(
  rawHtml: string,
  securityMode: SecurityMode
): { normalizedHtml: string; isFragment: boolean } {
  const csp = securityMode === 'strict-offline' ? STRICT_OFFLINE_CSP : COMPATIBLE_CSP;
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${csp}" />`;
  const viewportMeta = `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />`;

  if (isStandaloneSvg(rawHtml)) {
    return {
      isFragment: true,
      normalizedHtml: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
${cspMeta}
${viewportMeta}
${SANDBOX_SHIM_SCRIPT}
${SVG_WRAP_STYLE}
</head>
<body>
${rawHtml}
</body>
</html>`,
    };
  }

  const htmlTag = findRealTag(rawHtml, 'html');
  const headTag = findRealTag(rawHtml, 'head');
  const isFragment = !htmlTag && !headTag && !hasDoctypeHtmlPrefix(rawHtml);

  if (isFragment) {
    return {
      isFragment: true,
      normalizedHtml: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
${cspMeta}
${viewportMeta}
${SANDBOX_SHIM_SCRIPT}
${FRAGMENT_BASE_STYLE}
</head>
<body>
${rawHtml}
</body>
</html>`,
    };
  }

  if (headTag) {
    const closeHeadTag = findRealTag(rawHtml, 'head', headTag.end, true);
    const closeHeadStart = closeHeadTag ? closeHeadTag.start : -1;
    const processed =
      closeHeadStart !== -1
        ? processHeadInner(rawHtml.slice(headTag.end, closeHeadStart))
        : { headBody: '', hasViewport: false };
    const inject = `\n<meta charset="UTF-8" />\n${cspMeta}\n${processed.hasViewport ? '' : `${viewportMeta}\n`}${SANDBOX_SHIM_SCRIPT}\n`;

    return {
      isFragment: false,
      normalizedHtml:
        closeHeadStart !== -1
          ? rawHtml.slice(0, headTag.end) + inject + processed.headBody + rawHtml.slice(closeHeadStart)
          : rawHtml.slice(0, headTag.end) + inject + rawHtml.slice(headTag.end),
    };
  }

  if (htmlTag) {
    const restStart = htmlTag.end;
    const scanEnd = Math.min(rawHtml.length, restStart + 4096);
    const leading = relaxLeadingViewportMeta(rawHtml.slice(restStart, scanEnd));
    const synthHead = `\n<head>\n<meta charset="UTF-8" />\n${cspMeta}\n${leading.hasViewport ? '' : `${viewportMeta}\n`}${SANDBOX_SHIM_SCRIPT}\n</head>\n`;
    return {
      isFragment: false,
      normalizedHtml:
        rawHtml.slice(0, restStart) + synthHead + leading.chunk + rawHtml.slice(scanEnd),
    };
  }

  return {
    isFragment: false,
    normalizedHtml: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
${cspMeta}
${viewportMeta}
${SANDBOX_SHIM_SCRIPT}
</head>
<body>
${rawHtml}
</body>
</html>`,
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

function stripHeavyParts(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/data:[a-z0-9/+.-]+;base64,[a-z0-9+/=\s]{64,}/gi, ' ');
}

function extractTitle(stripped: string, fallback?: string): string {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(stripped);
  if (titleMatch?.[1]) {
    const clean = decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (clean) return clean.slice(0, 120);
  }
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(stripped);
  if (h1Match?.[1]) {
    const clean = decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (clean) return clean.slice(0, 120);
  }
  return (fallback?.trim() || '未命名 HTML').slice(0, 120);
}

function extractVisibleText(stripped: string): string {
  const withoutSvg = stripped.replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ');
  const textOnly = withoutSvg.replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(textOnly).replace(/\s+/g, ' ').trim();
}

const FALLBACK_ACCENTS = ['#4D6BFE', '#10A37F', '#D97757', '#615CED', '#0EA5E9', '#8B5CF6'];

function parseHexLuminance(hex: string): number | null {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (full.length !== 6) return null;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function isNeutralHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (full.length !== 6) return true;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  return spread < 24;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function extractSemanticCover(
  rawHtml: string,
  title: string,
  excerpt: string,
  isFragment: boolean
): SemanticCoverMeta {
  const sample = rawHtml.slice(0, 120_000);
  const lower = sample.toLowerCase();

  const features: SemanticCoverMeta['features'] = [];
  if (/echarts|chart\.js|chartjs|highcharts|recharts|apexcharts|chart-container|data-chart/i.test(sample)) {
    features.push('Chart');
  }
  if (lower.includes('<canvas')) features.push('Canvas');
  if (lower.includes('<svg')) features.push('SVG');
  if (/katex|mathjax|\\\(|\\\[|\$\$|class=["'][^"']*math/i.test(sample)) features.push('Math');
  if (lower.includes('<table')) features.push('Table');
  if (
    lower.includes('<script') &&
    /addeventlistener|onclick=|onchange=|oninput=|queryselector|getelementbyid/i.test(sample)
  ) {
    features.push('Interactive');
  }
  if (lower.includes('<pre') || lower.includes('<code')) features.push('Code');
  if (lower.includes('<form') || lower.includes('<input') || lower.includes('<select') || lower.includes('<textarea')) {
    features.push('Form');
  }

  let accentColor: string | null = null;
  const themeColor = /<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-fA-F]{3,6})["']/i.exec(sample);
  if (themeColor?.[1] && !isNeutralHex(themeColor[1])) accentColor = themeColor[1];

  if (!accentColor) {
    const varColor = /--(?:accent|primary|brand|color-primary)[a-z-]*\s*:\s*(#[0-9a-fA-F]{3,6})/i.exec(sample);
    if (varColor?.[1] && !isNeutralHex(varColor[1])) accentColor = varColor[1];
  }
  if (!accentColor) {
    const hexMatches = sample.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    for (const candidate of hexMatches.slice(0, 24)) {
      if (!isNeutralHex(candidate)) {
        accentColor = candidate;
        break;
      }
    }
  }
  if (!accentColor) {
    accentColor = FALLBACK_ACCENTS[hashString(title) % FALLBACK_ACCENTS.length];
  }

  let bgTone: SemanticCoverMeta['bgTone'] = 'light';
  const bodyBg = /body\s*\{[^}]*background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,6})/i.exec(sample);
  if (bodyBg?.[1]) {
    const lum = parseHexLuminance(bodyBg[1]);
    if (lum !== null && lum < 0.35) bgTone = 'dark';
    else if (!isNeutralHex(bodyBg[1])) bgTone = 'tinted';
  } else if (/body\s*\{[^}]*linear-gradient/i.test(sample)) {
    bgTone = 'tinted';
  }

  let layoutHint: SemanticCoverMeta['layoutHint'] = 'article';
  if (features.includes('Chart') || (features.includes('Canvas') && features.includes('Table'))) {
    layoutHint = 'dashboard';
  } else if (features.includes('Interactive') && features.includes('Form')) {
    layoutHint = 'app';
  } else if (/class=["'][^"']*slide|reveal\.js|data-slide/i.test(sample)) {
    layoutHint = 'slides';
  } else if (isFragment) {
    layoutHint = 'snippet';
  }

  return {
    accentColor,
    bgTone,
    heading: title.slice(0, 48),
    summary: excerpt.slice(0, 110),
    features,
    layoutHint,
  };
}

export interface NormalizeHtmlOptions {
  securityMode: SecurityMode;
  titleFallback?: string;
}

export interface NormalizeHtmlResult {
  normalizedHtml: string;
  title: string;
  excerpt: string;
  searchText: string;
  cover: SemanticCoverMeta;
  isFragment: boolean;
}

/**
 * Fast viewing path for already-ingested documents.
 * Skips text stripping, title/excerpt/search indexing, and semantic cover extraction.
 */
export function prepareHtmlForViewing(rawHtml: string, securityMode: SecurityMode): string {
  return injectIntoHtml(rawHtml, securityMode).normalizedHtml;
}

/**
 * Full ingest normalization: injects CSP/shims/viewport and extracts metadata for search & covers.
 */
export function normalizeHtmlForSandbox(
  rawHtml: string,
  options: NormalizeHtmlOptions
): NormalizeHtmlResult {
  const { normalizedHtml, isFragment } = injectIntoHtml(rawHtml, options.securityMode);

  const stripped = stripHeavyParts(rawHtml);
  const title = extractTitle(stripped, options.titleFallback);
  const visibleText = extractVisibleText(stripped);
  const excerpt = visibleText.slice(0, EXCERPT_LENGTH) || title;
  const searchText = `${title} ${visibleText}`.toLowerCase().slice(0, MAX_SEARCH_TEXT_LENGTH);
  const cover = extractSemanticCover(rawHtml, title, excerpt, isFragment);

  return { normalizedHtml, title, excerpt, searchText, cover, isFragment };
}
