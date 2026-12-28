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
html{margin:0;min-height:100%;background:#ffffff}
body{margin:0;min-height:100vh;width:100%;display:flex;align-items:center;justify-content:center;padding:14px;background:#ffffff}
body>svg{display:block;max-width:100%;height:auto;margin:auto;flex-shrink:0}
body>svg[viewBox]:not([width]),body>svg[width$="%"]{width:100%}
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
  function catchSecErr(p,fb){
    if(p&&typeof p.then==='function'){
      return p.then(undefined,function(err){
        if(err&&err.name==='SecurityError')return fb();
        throw err;
      });
    }
    return p;
  }
  function makeIdbErrorRequest(){
    var errListeners=[];
    var req={
      result:undefined,
      error:new Error('IndexedDB unavailable in sandbox'),
      readyState:'pending',
      source:null,
      transaction:null,
      onsuccess:null,
      onerror:null,
      onupgradeneeded:null,
      onblocked:null,
      addEventListener:function(t,fn){
        if(t==='error'&&typeof fn==='function'&&errListeners.indexOf(fn)===-1){
          errListeners.push(fn);
        }
      },
      removeEventListener:function(t,fn){
        if(t==='error'){
          var idx=errListeners.indexOf(fn);
          if(idx!==-1)errListeners.splice(idx,1);
        }
      }
    };
    setTimeout(function(){
      req.readyState='done';
      var ev={target:req,currentTarget:req,type:'error',preventDefault:function(){},stopPropagation:function(){}};
      if(typeof req.onerror==='function'){
        try{req.onerror.call(req,ev);}catch(_){}
      }
      var list=errListeners.slice();
      for(var i=0;i<list.length;i++){
        try{list[i].call(req,ev);}catch(_){}
      }
    },0);
    return req;
  }
  function makeIdbStub(nativeIdb){
    return {
      open:function(){
        if(nativeIdb&&typeof nativeIdb.open==='function'){
          try{return nativeIdb.open.apply(nativeIdb,arguments);}catch(_){}
        }
        return makeIdbErrorRequest();
      },
      deleteDatabase:function(){
        if(nativeIdb&&typeof nativeIdb.deleteDatabase==='function'){
          try{return nativeIdb.deleteDatabase.apply(nativeIdb,arguments);}catch(_){}
        }
        return makeIdbErrorRequest();
      },
      databases:function(){
        var fb=function(){return Promise.resolve([]);};
        if(nativeIdb&&typeof nativeIdb.databases==='function'){
          try{return catchSecErr(nativeIdb.databases.apply(nativeIdb,arguments),fb);}catch(_){}
        }
        return fb();
      },
      cmp:function(a,b){
        if(nativeIdb&&typeof nativeIdb.cmp==='function'){
          try{return nativeIdb.cmp.apply(nativeIdb,arguments);}catch(_){}
        }
        return a<b?-1:(a>b?1:0);
      }
    };
  }
  try{
    var _idb=window.indexedDB;
    if(_idb&&typeof _idb.open==='function'){
      var _origIdbOpen=_idb.open;
      try{Object.defineProperty(window,'indexedDB',{configurable:true,value:makeIdbStub(_idb)});}
      catch(_){
        try{_idb.open=function(){try{return _origIdbOpen.apply(_idb,arguments);}catch(__){return makeIdbErrorRequest();}};}catch(__){}
      }
    }
  }catch(_){
    try{Object.defineProperty(window,'indexedDB',{configurable:true,value:makeIdbStub(null)});}catch(__){}
  }
  function makeNoopCache(){
    return {
      match:function(){return Promise.resolve(undefined);},
      matchAll:function(){return Promise.resolve([]);},
      add:function(){return Promise.resolve();},
      addAll:function(){return Promise.resolve();},
      put:function(){return Promise.resolve();},
      delete:function(){return Promise.resolve(false);},
      keys:function(){return Promise.resolve([]);}
    };
  }
  function makeCachesStub(nativeCaches){
    var openFb=function(){return Promise.resolve(makeNoopCache());};
    var undefFb=function(){return Promise.resolve(undefined);};
    var falseFb=function(){return Promise.resolve(false);};
    var emptyFb=function(){return Promise.resolve([]);};
    return {
      open:function(){if(nativeCaches&&typeof nativeCaches.open==='function'){try{return catchSecErr(nativeCaches.open.apply(nativeCaches,arguments),openFb);}catch(_){}}return openFb();},
      match:function(){if(nativeCaches&&typeof nativeCaches.match==='function'){try{return catchSecErr(nativeCaches.match.apply(nativeCaches,arguments),undefFb);}catch(_){}}return undefFb();},
      has:function(){if(nativeCaches&&typeof nativeCaches.has==='function'){try{return catchSecErr(nativeCaches.has.apply(nativeCaches,arguments),falseFb);}catch(_){}}return falseFb();},
      delete:function(){if(nativeCaches&&typeof nativeCaches.delete==='function'){try{return catchSecErr(nativeCaches.delete.apply(nativeCaches,arguments),falseFb);}catch(_){}}return falseFb();},
      keys:function(){if(nativeCaches&&typeof nativeCaches.keys==='function'){try{return catchSecErr(nativeCaches.keys.apply(nativeCaches,arguments),emptyFb);}catch(_){}}return emptyFb();}
    };
  }
  try{
    var _caches=window.caches;
    if(_caches&&typeof _caches.open==='function'){
      try{Object.defineProperty(window,'caches',{configurable:true,value:makeCachesStub(_caches)});}catch(_){}
    }
  }catch(_){
    try{Object.defineProperty(window,'caches',{configurable:true,value:makeCachesStub(null)});}catch(__){}
  }
  function makeLocksStub(nativeLocks){
    return {
      request:function(name,opts,cb){
        var fn=typeof opts==='function'?opts:cb;
        var mode=(opts&&typeof opts==='object'&&opts.mode)||'exclusive';
        var cbCalled=false;
        var runFb=function(){
          try{return Promise.resolve(typeof fn==='function'?fn({name:String(name||''),mode:mode}):undefined);}
          catch(err){return Promise.reject(err);}
        };
        if(nativeLocks&&typeof nativeLocks.request==='function'){
          var wrappedFn=typeof fn==='function'?function(){cbCalled=true;return fn.apply(this,arguments);}:fn;
          var callArgs=typeof opts==='function'?[name,wrappedFn]:[name,opts,wrappedFn];
          try{
            var res=nativeLocks.request.apply(nativeLocks,callArgs);
            if(res&&typeof res.then==='function'){
              return res.then(undefined,function(err){
                if(!cbCalled&&err&&err.name==='SecurityError')return runFb();
                throw err;
              });
            }
            return res;
          }catch(_){}
        }
        return runFb();
      },
      query:function(){
        var fb=function(){return Promise.resolve({held:[],pending:[]});};
        if(nativeLocks&&typeof nativeLocks.query==='function'){
          try{return catchSecErr(nativeLocks.query.apply(nativeLocks,arguments),fb);}catch(_){}
        }
        return fb();
      }
    };
  }
  try{
    var _navLocksHost=window.navigator;
    if(_navLocksHost){
      try{
        var _locks=_navLocksHost.locks;
        if(_locks&&typeof _locks.request==='function'){
          try{Object.defineProperty(_navLocksHost,'locks',{configurable:true,value:makeLocksStub(_locks)});}catch(_){}
        }
      }catch(_){
        try{Object.defineProperty(_navLocksHost,'locks',{configurable:true,value:makeLocksStub(null)});}catch(__){}
      }
    }
  }catch(_){}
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
  function findAnchorEl(node){
    var el=node&&node.nodeType===3?(node.parentElement||node.parentNode):node;
    while(el&&String(el.tagName||'').toUpperCase()!=='A'){
      el=el.parentElement||(el.parentNode&&el.parentNode.nodeType===1?el.parentNode:null);
    }
    return el||null;
  }
  function getAnchorHref(el){
    if(!el||typeof el.getAttribute!=='function')return '';
    var raw=el.getAttribute('href');
    if(raw===null||raw===''){
      raw=el.getAttribute('xlink:href');
      if((raw===null||raw==='')&&typeof el.getAttributeNS==='function'){
        try{raw=el.getAttributeNS('http://www.w3.org/1999/xlink','href');}catch(_){}
      }
    }
    return raw||'';
  }
  document.addEventListener('click',function(ev){
    var el=findAnchorEl(ev.target);
    if(!el)return;
    var raw=getAnchorHref(el);
    if(forwardLink(raw))ev.preventDefault();
  },true);
  document.addEventListener('click',function(ev){
    if(ev.defaultPrevented||!isZoomMode)return;
    var el=findAnchorEl(ev.target);
    if(!el)return;
    var raw=getAnchorHref(el);
    if(raw.charAt(0)!=='#'||raw.length<=1)return;
    var fragId=raw.slice(1);
    try{fragId=decodeURIComponent(fragId);}catch(_){}
    var anchorTarget=fragId&&typeof document.getElementById==='function'?document.getElementById(fragId):null;
    if(!anchorTarget&&fragId&&typeof document.querySelector==='function'){
      var escId=fragId.replace(/\\\\/g,'\\\\\\\\').replace(/"/g,'\\\\"');
      try{anchorTarget=document.querySelector('[name="'+escId+'"]');}catch(_){}
    }
    if(!anchorTarget&&fragId&&typeof document.getElementsByName==='function'){
      try{var named=document.getElementsByName(fragId);if(named&&named.length)anchorTarget=named[0];}catch(_){}
    }
    if(anchorTarget&&typeof anchorTarget.getBoundingClientRect==='function'){
      ev.preventDefault();
      try{
        measureDoc();
        var ar=anchorTarget.getBoundingClientRect();
        var avp=getViewport();
        var amp=maxPanFor(curZoom);
        var targetDocY=panY+ar.top/curZoom;
        var targetPanY=clampVal(targetDocY-16/curZoom,0,amp.y);
        var targetPanX=panX;
        if(ar.left<0||ar.left>avp.vw){
          targetPanX=clampVal(panX+ar.left/curZoom,0,amp.x);
        }
        animateTo(curZoom,targetPanX,targetPanY,180,false);
      }catch(_){}
    }else if(fragId.toLowerCase()==='top'){
      ev.preventDefault();
      animateTo(curZoom,panX,0,180,false);
    }
  },false);
  var cspBlockedCount=0,cspBlockedHosts=[],cspTimer=null;
  document.addEventListener('securitypolicyviolation',function(e){
    cspBlockedCount++;
    try{
      var uri=e&&typeof e.blockedURI==='string'?e.blockedURI:'';
      if(uri&&cspBlockedHosts.length<3&&/^(?:https?:)?\\/\\//i.test(uri)){
        var u=new URL(uri.indexOf('//')===0?'https:'+uri:uri);
        var host=(u.hostname||'').toLowerCase();
        if(host&&cspBlockedHosts.indexOf(host)===-1)cspBlockedHosts.push(host);
      }
    }catch(_){}
    if(cspTimer)return;
    cspTimer=setTimeout(function(){
      cspTimer=null;
      try{window.parent.postMessage({type:'hv:csp-blocked',count:cspBlockedCount,hosts:cspBlockedHosts.slice()},'*');}catch(_){}
    },250);
  });
  var SVG_NS='http://www.w3.org/2000/svg';
  var HTML_NS='http://www.w3.org/1999/xhtml';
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
  function isSvgSearchableParent(el){
    if(!el||el.namespaceURI!==SVG_NS)return false;
    var ln=String(el.localName||el.tagName||'').toLowerCase();
    var validTag=ln==='text'||ln==='tspan'||ln==='textpath';
    var hasTextAncestor=validTag;
    var cur=el;
    while(cur&&cur!==document.body){
      var cln=String(cur.localName||cur.tagName||'').toLowerCase();
      if(cln==='defs'||cln==='title'||cln==='desc'||cln==='style'||cln==='script'||cln==='symbol'||cln==='clippath'||cln==='mask')return false;
      if(cln==='text')hasTextAncestor=true;
      if(cln==='svg')break;
      cur=cur.parentElement||(cur.parentNode&&cur.parentNode.nodeType===1?cur.parentNode:null);
    }
    return (validTag||(ln==='a'&&hasTextAncestor));
  }
  function highlightFind(q){
    clearFind();
    var needle=String(q||'').toLowerCase();
    if(!needle||!document.body)return;
    var docMode=typeof document.body.getAttribute==='function'?(document.body.getAttribute('data-hv-doc-mode')||''):'';
    function isHiddenForFind(el){
      var cur=el;
      while(cur&&cur!==document.body){
        if(cur.tagName==='TEMPLATE')return true;
        if(typeof cur.hasAttribute==='function'&&cur.hasAttribute('hidden'))return true;
        if(cur.classList){
          if(docMode==='native'&&cur.classList.contains('hv-doc-source'))return true;
          if(docMode==='mobile'&&cur.classList.contains('hv-native-stage'))return true;
        }
        if(cur.style&&(cur.style.display==='none'||cur.style.visibility==='hidden'))return true;
        if(typeof window.getComputedStyle==='function'){
          try{
            var cs=window.getComputedStyle(cur);
            if(cs&&(cs.display==='none'||cs.visibility==='hidden'))return true;
          }catch(_){}
        }
        cur=cur.parentElement||(cur.parentNode&&cur.parentNode.nodeType===1?cur.parentNode:null);
      }
      return false;
    }
    var walker=document.createTreeWalker(document.body,4);
    var nodes=[],n;
    while((n=walker.nextNode())){
      var p=n.parentElement||(n.parentNode&&n.parentNode.nodeType===1?n.parentNode:null);
      if(!p)continue;
      var isHtml=p.namespaceURI===HTML_NS;
      var isSvg=!isHtml&&isSvgSearchableParent(p);
      if(!isHtml&&!isSvg)continue;
      if(isHtml){
        var tag=p.tagName;
        if(tag==='SCRIPT'||tag==='STYLE'||tag==='NOSCRIPT'||tag==='TEXTAREA'||tag==='TEMPLATE')continue;
      }
      if(n.nodeValue&&n.nodeValue.toLowerCase().indexOf(needle)!==-1&&!isHiddenForFind(p))nodes.push({node:n,isSvg:isSvg});
    }
    var limit=300;
    for(var i=0;i<nodes.length&&findMarks.length<limit;i++){
      var item=nodes[i],node=item.node,isSvgNode=item.isSvg;
      var txt=node.nodeValue||'',low=txt.toLowerCase(),pos=0,idx;
      var frag=document.createDocumentFragment(),changed=false;
      while((idx=low.indexOf(needle,pos))!==-1&&findMarks.length<limit){
        if(idx>pos)frag.appendChild(document.createTextNode(txt.slice(pos,idx)));
        var mark;
        if(isSvgNode&&typeof document.createElementNS==='function'){
          mark=document.createElementNS(SVG_NS,'tspan');
          mark.setAttribute('data-hv-find','1');
          mark.style.cssText='fill:#111;font-weight:700;paint-order:stroke;stroke:#fde68a;stroke-width:0.28em;stroke-linejoin:round';
        }else{
          mark=document.createElement('mark');
          mark.setAttribute('data-hv-find','1');
          mark.style.cssText='background:#fde68a;color:#111;border-radius:2px;padding:0 1px';
        }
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
  var MIN_SCALE=1,MAX_SCALE=5,RB_MIN=0.86,RB_MAX=5.4,ZOOM_EPS=1.005;
  var curZoom=1,panX=0,panY=0,lockedScrollX=0,lockedScrollY=0;
  var isZoomMode=false,docW=0,docH=0;
  var savedHtmlOverflow='',savedBodyOverflow='',savedHtmlTouchAction='';
  var anchoredFixed=[],fixedTransitionRaf=null,pendingFixedTransitions=[];
  var animRaf=null,animState=null;
  var flingRaf=null,flingState=null;
  var pinchActive=false,pinchReady=false,pinchMoved=false,pinchRaf=null;
  var pinchStartDist=0,pinchStartScale=1,pinchStartMidX=0,pinchStartMidY=0;
  var pinchAnchorX=0,pinchAnchorY=0,pinchFocalDocX=0,pinchFocalDocY=0;
  var pinchPendingScale=1,pinchPendingPanX=0,pinchPendingPanY=0;
  var panTracking=false,panMoved=false,panRaf=null;
  var panStartScreenX=0,panStartScreenY=0,panStartPanX=0,panStartPanY=0;
  var panLastScreenX=0,panLastScreenY=0,panLastTime=0,panVelX=0,panVelY=0;
  var panPendingX=0,panPendingY=0;
  var tapStartTime=0,tapStartX=0,tapStartY=0,tapClientX=0,tapClientY=0;
  var tapTarget=null,tapMoved=false,wasMultiTouch=false,interruptedScaleAnim=false;
  var lastTapTime=0,lastTapX=0,lastTapY=0;
  function nowMs(){
    return (typeof performance!=='undefined'&&performance&&typeof performance.now==='function')?performance.now():Date.now();
  }
  function getViewport(){
    var de=document.documentElement;
    return {
      vw:window.innerWidth||(de&&de.clientWidth)||360,
      vh:window.innerHeight||(de&&de.clientHeight)||640
    };
  }
  function measureDoc(){
    var vp=getViewport();
    var de=document.documentElement,b=document.body;
    if(isZoomMode){
      docW=Math.max(vp.vw,(de&&de.offsetWidth)||0,(b&&b.scrollWidth)||0,(b&&b.offsetWidth)||0);
      docH=Math.max(vp.vh,(de&&de.offsetHeight)||0,(b&&b.scrollHeight)||0,(b&&b.offsetHeight)||0);
    }else{
      docW=Math.max(vp.vw,(de&&de.scrollWidth)||0,(b&&b.scrollWidth)||0);
      docH=Math.max(vp.vh,(de&&de.scrollHeight)||0,(b&&b.scrollHeight)||0);
    }
    return vp;
  }
  function scrollInstant(x,y){
    var de=document.documentElement;
    var prevSb=de&&de.style?de.style.scrollBehavior:'';
    if(de&&de.style)de.style.scrollBehavior='auto';
    try{window.scrollTo(x,y);}catch(_){}
    if(de&&de.style)de.style.scrollBehavior=prevSb;
  }
  function maxPanFor(s){
    var vp=getViewport();
    var effS=Math.max(1,s);
    return {
      x:Math.max(0,docW-vp.vw/effS),
      y:Math.max(0,docH-vp.vh/effS)
    };
  }
  function clampVal(v,lo,hi){return v<lo?lo:(v>hi?hi:v);}
  function applyScaleRubberband(raw){
    if(raw>=MIN_SCALE&&raw<=MAX_SCALE)return raw;
    if(raw<MIN_SCALE){
      var o=MIN_SCALE-raw;
      return Math.max(RB_MIN,MIN_SCALE-((MIN_SCALE-RB_MIN)*o)/(o+0.35));
    }
    var hi=raw-MAX_SCALE;
    return Math.min(RB_MAX,MAX_SCALE+((RB_MAX-MAX_SCALE)*hi)/(hi+1.2));
  }
  function applyPanRubberband(v,maxV,s,vpSize){
    if(v>=0&&v<=maxV)return v;
    var cap=(vpSize*0.22)/Math.max(1,s);
    if(v<0)return -Math.min(cap,(-v)*0.32);
    return maxV+Math.min(cap,(v-maxV)*0.32);
  }
  function bezierCoord(t,p1,p2){
    var u=1-t;
    return 3*u*u*t*p1+3*u*t*t*p2+t*t*t;
  }
  function bezierDeriv(t,p1,p2){
    var u=1-t;
    return 3*u*u*p1+6*u*t*(p2-p1)+3*t*t*(1-p2);
  }
  function easeOutCubicBezier(x){
    if(x<=0)return 0;
    if(x>=1)return 1;
    var t=x;
    for(var i=0;i<5;i++){
      var err=bezierCoord(t,0.22,0.36)-x;
      var d=bezierDeriv(t,0.22,0.36);
      if(Math.abs(err)<1e-4||Math.abs(d)<1e-5)break;
      t=clampVal(t-err/d,0,1);
    }
    return bezierCoord(t,1,1);
  }
  function postZoomChanged(z,gesturing){
    try{window.parent.postMessage({type:'hv:zoom-changed',zoom:z,gesturing:Boolean(gesturing)},'*');}catch(_){}
  }
  function setDocZoomedAttr(zoomed){
    var de=document.documentElement;
    if(!de)return;
    var val=zoomed?'true':'false';
    if(de.dataset){de.dataset.hvZoomed=val;}
    else if(typeof de.setAttribute==='function'){de.setAttribute('data-hv-zoomed',val);}
  }
  setDocZoomedAttr(false);
  function setWillChange(active){
    var de=document.documentElement;
    if(!de||!de.style)return;
    de.style.willChange=active?'transform':'';
  }
  function applyTransform(activeWillChange){
    var de=document.documentElement;
    if(!de||!de.style)return;
    var tx=lockedScrollX-panX*curZoom;
    var ty=lockedScrollY-panY*curZoom;
    de.style.transformOrigin='0 0';
    de.style.willChange=activeWillChange?'transform':'';
    de.style.transform='translate3d('+tx+'px, '+ty+'px, 0) scale('+curZoom+')';
  }
  function flushPendingFixedTransitions(){
    if(fixedTransitionRaf!==null){
      try{cancelAnimationFrame(fixedTransitionRaf);}catch(_){}
      fixedTransitionRaf=null;
    }
    for(var i=0;i<pendingFixedTransitions.length;i++){
      var it=pendingFixedTransitions[i];
      try{it.el.style.transition=it.origTransition;}catch(_){}
    }
    pendingFixedTransitions=[];
  }
  function collectFixedCandidates(){
    if(!document.body||typeof window.getComputedStyle!=='function')return [];
    var de=document.documentElement;
    if(!de||typeof de.getBoundingClientRect!=='function')return [];
    var seen=[];
    var candidates=[];
    function addCandidate(el){
      if(!el||el.nodeType!==1||candidates.length>=160)return;
      var tag=el.tagName;
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='LINK'||tag==='META'||tag==='TEMPLATE')return;
      if(seen.indexOf(el)!==-1)return;
      seen.push(el);
      candidates.push(el);
    }
    var children=document.body.children||[];
    for(var i=0;i<children.length&&candidates.length<120;i++){
      var c=children[i];
      addCandidate(c);
      var grand=c.children||[];
      for(var j=0;j<grand.length&&candidates.length<120;j++){
        var g=grand[j];
        addCandidate(g);
        var great=g.children||[];
        for(var d3=0;d3<great.length&&candidates.length<120;d3++){
          addCandidate(great[d3]);
        }
      }
    }
    if(typeof document.querySelectorAll==='function'){
      try{
        var sem=document.querySelectorAll('header,nav,footer,aside,[style*="fixed"],[class*="fixed"]');
        for(var k=0;k<sem.length&&candidates.length<160;k++){
          addCandidate(sem[k]);
        }
      }catch(_){}
    }
    var fixed=[];
    for(var m=0;m<candidates.length;m++){
      var el=candidates[m];
      try{
        var cs=window.getComputedStyle(el);
        if(!cs||cs.position!=='fixed'||cs.display==='none'||cs.visibility==='hidden')continue;
        var rect=el.getBoundingClientRect();
        if(rect.width<=0||rect.height<=0)continue;
        fixed.push({el:el,beforeRect:rect,compTransform:cs.transform||''});
      }catch(_){}
    }
    if(fixed.length<=1)return fixed;
    var filtered=[];
    for(var f=0;f<fixed.length;f++){
      var cur=fixed[f].el.parentElement;
      var hasFixedAncestor=false;
      while(cur&&cur!==document.body){
        for(var p=0;p<fixed.length;p++){
          if(fixed[p].el===cur){hasFixedAncestor=true;break;}
        }
        if(hasFixedAncestor)break;
        cur=cur.parentElement;
      }
      if(!hasFixedAncestor)filtered.push(fixed[f]);
    }
    return filtered;
  }
  function restoreFixedElements(){
    flushPendingFixedTransitions();
    var toRestoreTransition=[];
    for(var i=0;i<anchoredFixed.length;i++){
      var item=anchoredFixed[i];
      try{
        item.el.style.transform=item.origTransform;
        item.el.style.width=item.origWidth;
        toRestoreTransition.push({el:item.el,origTransition:item.origTransition});
      }catch(_){}
    }
    anchoredFixed=[];
    if(toRestoreTransition.length>0){
      pendingFixedTransitions=toRestoreTransition;
      fixedTransitionRaf=requestAnimationFrame(flushPendingFixedTransitions);
    }
  }
  function enterZoomMode(){
    if(isZoomMode)return;
    flushPendingFixedTransitions();
    var de=document.documentElement,b=document.body;
    var vp=measureDoc();
    var origScrollX=window.scrollX||(de&&de.scrollLeft)||0;
    var origScrollY=window.scrollY||(de&&de.scrollTop)||0;
    panX=origScrollX;
    panY=origScrollY;
    var needFixedScan=origScrollY>0||origScrollX>0||docH>vp.vh+2||docW>vp.vw+2;
    var fixedPre=needFixedScan?collectFixedCandidates():[];
    var needBodyVisible=false;
    if(de&&b&&b.style&&typeof window.getComputedStyle==='function'){
      try{
        var deCs=window.getComputedStyle(de);
        var bCs=window.getComputedStyle(b);
        var deOv=(deCs&&(deCs.overflow||'visible'))||'visible';
        var bOv=(bCs&&(bCs.overflow||'visible'))||'visible';
        var bOvX=(bCs&&(bCs.overflowX||'visible'))||'visible';
        var bOvY=(bCs&&(bCs.overflowY||'visible'))||'visible';
        if(deOv==='visible'&&(b.scrollTop||0)===0&&(b.scrollLeft||0)===0&&(bOv!=='visible'||bOvX!=='visible'||bOvY!=='visible')){
          needBodyVisible=true;
        }
      }catch(_){}
    }
    if(de&&de.style){
      savedHtmlOverflow=de.style.overflow||'';
      savedHtmlTouchAction=de.style.touchAction||'';
    }
    if(b&&b.style){
      savedBodyOverflow=b.style.overflow||'';
    }
    isZoomMode=true;
    setDocZoomedAttr(true);
    if(origScrollX!==0||origScrollY!==0){
      scrollInstant(0,0);
    }
    if(de&&de.style){
      de.style.overflow='hidden';
      de.style.touchAction='none';
    }
    if(needBodyVisible&&b&&b.style){
      b.style.overflow='visible';
    }
    lockedScrollX=window.scrollX||(de&&de.scrollLeft)||0;
    lockedScrollY=window.scrollY||(de&&de.scrollTop)||0;
    if(fixedPre.length>0){
      var prevZoom=curZoom;
      curZoom=1;
      applyTransform(false);
      var afterRects=[];
      for(var i=0;i<fixedPre.length;i++){
        try{afterRects.push(fixedPre[i].el.getBoundingClientRect());}catch(_){afterRects.push(null);}
      }
      for(var j=0;j<fixedPre.length;j++){
        var ar=afterRects[j];
        if(!ar)continue;
        var br=fixedPre[j].beforeRect;
        var dx=br.left-ar.left;
        var dy=br.top-ar.top;
        var dw=Math.abs(ar.width-br.width);
        if(Math.abs(dx)>0.5||Math.abs(dy)>0.5||dw>1){
          var fel=fixedPre[j].el;
          anchoredFixed.push({
            el:fel,
            origTransform:fel.style.transform||'',
            origTransition:fel.style.transition||'',
            origWidth:fel.style.width||''
          });
          fel.style.transition='none';
          if(dw>1)fel.style.width=br.width+'px';
          var ct=fixedPre[j].compTransform;
          fel.style.transform='translate3d('+dx+'px, '+dy+'px, 0)'+(ct&&ct!=='none'?' '+ct:'');
        }
      }
      curZoom=prevZoom;
    }
  }
  function exitZoomMode(){
    if(!isZoomMode){
      curZoom=1;
      return;
    }
    var targetScrollX=Math.max(0,Math.round(panX));
    var targetScrollY=Math.max(0,Math.round(panY));
    isZoomMode=false;
    setDocZoomedAttr(false);
    curZoom=1;
    panX=0;
    panY=0;
    lockedScrollX=0;
    lockedScrollY=0;
    restoreFixedElements();
    var de=document.documentElement,b=document.body;
    if(de&&de.style){
      de.style.transform='';
      de.style.transformOrigin='';
      de.style.willChange='';
      de.style.overflow=savedHtmlOverflow;
      de.style.touchAction=savedHtmlTouchAction;
    }
    if(b&&b.style){
      b.style.overflow=savedBodyOverflow;
    }
    scrollInstant(targetScrollX,targetScrollY);
  }
  function stopAnimations(){
    if(animRaf!==null){
      try{cancelAnimationFrame(animRaf);}catch(_){}
      animRaf=null;
    }
    animState=null;
    if(flingRaf!==null){
      try{cancelAnimationFrame(flingRaf);}catch(_){}
      flingRaf=null;
    }
    flingState=null;
  }
  function cancelPendingGestureRafs(){
    if(pinchRaf!==null){
      try{cancelAnimationFrame(pinchRaf);}catch(_){}
      pinchRaf=null;
    }
    if(panRaf!==null){
      try{cancelAnimationFrame(panRaf);}catch(_){}
      panRaf=null;
    }
    pinchActive=false;
    pinchReady=false;
    pinchMoved=false;
    panTracking=false;
    panMoved=false;
  }
  function animateTo(targetScale,targetPanX,targetPanY,durationMs,notifyOnDone){
    stopAnimations();
    var startScale=curZoom,startPanX=panX,startPanY=panY;
    var dur=Math.max(1,durationMs||220);
    var startTime=nowMs();
    animState={
      startScale:startScale,startPanX:startPanX,startPanY:startPanY,
      targetScale:targetScale,targetPanX:targetPanX,targetPanY:targetPanY,
      startTime:startTime,dur:dur,notifyOnDone:notifyOnDone!==false
    };
    function step(){
      animRaf=null;
      var st=animState;
      if(!st)return;
      var t=clampVal((nowMs()-st.startTime)/st.dur,0,1);
      var k=easeOutCubicBezier(t);
      curZoom=st.startScale+(st.targetScale-st.startScale)*k;
      panX=st.startPanX+(st.targetPanX-st.startPanX)*k;
      panY=st.startPanY+(st.targetPanY-st.startPanY)*k;
      if(t<1){
        applyTransform(true);
        animRaf=requestAnimationFrame(step);
        return;
      }
      animState=null;
      curZoom=st.targetScale;
      panX=st.targetPanX;
      panY=st.targetPanY;
      if(curZoom<=ZOOM_EPS){
        exitZoomMode();
        if(st.notifyOnDone)postZoomChanged(1,false);
      }else{
        applyTransform(false);
        if(st.notifyOnDone)postZoomChanged(curZoom,false);
      }
    }
    applyTransform(true);
    animRaf=requestAnimationFrame(step);
  }
  function settleZoomState(notifyIfInBounds){
    if(!isZoomMode){
      if(curZoom!==1)curZoom=1;
      return;
    }
    var targetScale=clampVal(curZoom,MIN_SCALE,MAX_SCALE);
    if(targetScale<=ZOOM_EPS)targetScale=MIN_SCALE;
    var mp=maxPanFor(targetScale);
    var targetX=clampVal(panX,0,mp.x);
    var targetY=clampVal(panY,0,mp.y);
    var needSpring=Math.abs(targetScale-curZoom)>0.001||Math.abs(targetX-panX)>0.5||Math.abs(targetY-panY)>0.5;
    if(needSpring){
      animateTo(targetScale,targetX,targetY,220,true);
    }else if(targetScale<=ZOOM_EPS){
      panX=targetX;
      panY=targetY;
      exitZoomMode();
      postZoomChanged(1,false);
    }else{
      curZoom=targetScale;
      panX=targetX;
      panY=targetY;
      applyTransform(false);
      if(notifyIfInBounds)postZoomChanged(curZoom,false);
    }
  }
  function startFling(vx,vy){
    stopAnimations();
    flingState={vx:vx,vy:vy,lastTime:nowMs()};
    function step(){
      flingRaf=null;
      var st=flingState;
      if(!st||!isZoomMode||curZoom<=ZOOM_EPS){
        flingState=null;
        return;
      }
      var now=nowMs();
      var dt=clampVal(now-st.lastTime,1,32);
      st.lastTime=now;
      var decay=Math.pow(0.95,dt/16.667);
      st.vx*=decay;
      st.vy*=decay;
      var vp=getViewport();
      var mp=maxPanFor(curZoom);
      var nextX=panX-(st.vx*dt)/curZoom;
      var nextY=panY-(st.vy*dt)/curZoom;
      if(nextX<0||nextX>mp.x){
        nextX=applyPanRubberband(nextX,mp.x,curZoom,vp.vw);
        st.vx*=0.5;
      }
      if(nextY<0||nextY>mp.y){
        nextY=applyPanRubberband(nextY,mp.y,curZoom,vp.vh);
        st.vy*=0.5;
      }
      panX=nextX;
      panY=nextY;
      var speed=Math.hypot(st.vx,st.vy);
      if(speed>=0.03){
        applyTransform(true);
        flingRaf=requestAnimationFrame(step);
        return;
      }
      flingState=null;
      var clampedX=clampVal(panX,0,mp.x);
      var clampedY=clampVal(panY,0,mp.y);
      if(Math.abs(clampedX-panX)>0.5||Math.abs(clampedY-panY)>0.5){
        animateTo(curZoom,clampedX,clampedY,220,false);
      }else{
        panX=clampedX;
        panY=clampedY;
        applyTransform(false);
      }
    }
    applyTransform(true);
    flingRaf=requestAnimationFrame(step);
  }
  function isInteractiveTarget(node){
    var el=node&&node.nodeType===3?node.parentElement:node;
    if(!el||el.nodeType!==1)return false;
    if(typeof el.closest==='function'){
      try{
        if(el.closest('a,button,input,textarea,select,label,summary,[role="button"],[contenteditable],[onclick],canvas'))return true;
      }catch(_){}
    }
    var cur=el;
    while(cur&&cur.nodeType===1){
      var tag=cur.tagName;
      if(tag==='A'||tag==='BUTTON'||tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||tag==='LABEL'||tag==='SUMMARY'||tag==='CANVAS')return true;
      if(typeof cur.getAttribute==='function'){
        var role=cur.getAttribute('role');
        if(role&&role.toLowerCase()==='button')return true;
        var ce=cur.getAttribute('contenteditable');
        if(ce!==null&&ce.toLowerCase()!=='false')return true;
        if(cur.getAttribute('onclick')!==null)return true;
      }
      cur=cur.parentElement;
    }
    return false;
  }
  window.addEventListener('message',function(ev){
    if(ev.source!==window.parent)return;
    var d=ev.data;
    if(!d||typeof d!=='object')return;
    if(d.type==='hv:set-zoom'&&typeof d.zoom==='number'&&isFinite(d.zoom)){
      stopAnimations();
      cancelPendingGestureRafs();
      var z=clampVal(d.zoom,MIN_SCALE,MAX_SCALE);
      var vp=getViewport();
      if(z<=ZOOM_EPS){
        if(isZoomMode){
          var fdx=panX+(vp.vw/2)/curZoom;
          var fdy=panY+(vp.vh/2)/curZoom;
          var mp1=maxPanFor(1);
          panX=clampVal(fdx-vp.vw/2,0,mp1.x);
          panY=clampVal(fdy-vp.vh/2,0,mp1.y);
          exitZoomMode();
        }else{
          curZoom=1;
        }
        return;
      }
      if(!isZoomMode)enterZoomMode();
      var cx=panX+(vp.vw/2)/curZoom;
      var cy=panY+(vp.vh/2)/curZoom;
      curZoom=z;
      var mpz=maxPanFor(z);
      panX=clampVal(cx-(vp.vw/2)/z,0,mpz.x);
      panY=clampVal(cy-(vp.vh/2)/z,0,mpz.y);
      applyTransform(false);
      return;
    }
    if(d.type==='hv:set-night-filter'){
      var existing=(typeof document.getElementById==='function'&&document.getElementById('hv-night-filter'))||document.querySelector('style[data-hv-night]');
      if(d.enabled){
        if(!existing){
          var st=document.createElement('style');
          st.id='hv-night-filter';
          st.setAttribute('data-hv-night','1');
          st.textContent='html{filter:invert(0.92) hue-rotate(180deg)!important;background:#111!important}img,video,canvas,picture,iframe,svg image,[data-hv-no-invert]{filter:invert(1) hue-rotate(180deg)!important}picture img{filter:none!important}[data-hv-no-invert] img,[data-hv-no-invert] video,[data-hv-no-invert] canvas,[data-hv-no-invert] picture,[data-hv-no-invert] iframe,[data-hv-no-invert] svg image,[data-hv-no-invert] [data-hv-no-invert]{filter:none!important}';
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
        var fm=findMarks[i];
        var isActive=i===findIdx;
        if(fm.namespaceURI===SVG_NS){
          fm.style.fill='#111';
          fm.style.stroke=isActive?'#f59e0b':'#fde68a';
          fm.style.strokeWidth=isActive?'0.42em':'0.28em';
        }else{
          fm.style.background=isActive?'#f59e0b':'#fde68a';
          fm.style.outline=isActive?'2px solid #d97706':'none';
        }
      }
      if(findIdx>=0&&findMarks[findIdx]){
        var activeMark=findMarks[findIdx];
        if(isZoomMode&&typeof activeMark.getBoundingClientRect==='function'){
          try{
            measureDoc();
            var r=activeMark.getBoundingClientRect();
            var fvp=getViewport();
            var mDocX=panX+(r.left+r.width/2)/curZoom;
            var mDocY=panY+(r.top+r.height/2)/curZoom;
            var fmp=maxPanFor(curZoom);
            var targetPanX=clampVal(mDocX-fvp.vw/(2*curZoom),0,fmp.x);
            var targetPanY=clampVal(mDocY-fvp.vh/(2*curZoom),0,fmp.y);
            animateTo(curZoom,targetPanX,targetPanY,180,false);
          }catch(_){}
        }else{
          var scrollTarget=activeMark;
          if(scrollTarget.namespaceURI===SVG_NS&&typeof scrollTarget.scrollIntoView!=='function'&&scrollTarget.parentNode){
            scrollTarget=scrollTarget.parentNode;
          }
          try{scrollTarget.scrollIntoView({block:'center',behavior:'smooth'});}catch(_){
            try{scrollTarget.scrollIntoView();}catch(__){}
          }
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
  function pinchDist(a,b){
    return Math.hypot((b.screenX||0)-(a.screenX||0),(b.screenY||0)-(a.screenY||0));
  }
  function initPinch(t0,t1){
    var d=pinchDist(t0,t1);
    if(d<10)return false;
    stopAnimations();
    var vp=getViewport();
    var de=document.documentElement;
    var basePanX=isZoomMode?panX:(window.scrollX||(de&&de.scrollLeft)||0);
    var basePanY=isZoomMode?panY:(window.scrollY||(de&&de.scrollTop)||0);
    if(!isZoomMode)measureDoc();
    pinchStartDist=d;
    pinchStartScale=curZoom;
    pinchStartMidX=((t0.screenX||0)+(t1.screenX||0))/2;
    pinchStartMidY=((t0.screenY||0)+(t1.screenY||0))/2;
    pinchAnchorX=clampVal(((t0.clientX||0)+(t1.clientX||0))/2,0,vp.vw);
    pinchAnchorY=clampVal(((t0.clientY||0)+(t1.clientY||0))/2,0,vp.vh);
    pinchFocalDocX=basePanX+pinchAnchorX/Math.max(0.01,curZoom);
    pinchFocalDocY=basePanY+pinchAnchorY/Math.max(0.01,curZoom);
    pinchPendingScale=curZoom;
    pinchPendingPanX=basePanX;
    pinchPendingPanY=basePanY;
    pinchReady=true;
    return true;
  }
  function commitPinchFrame(){
    pinchRaf=null;
    if(!pinchActive||!pinchReady)return;
    if(!isZoomMode)enterZoomMode();
    curZoom=pinchPendingScale;
    panX=pinchPendingPanX;
    panY=pinchPendingPanY;
    applyTransform(true);
    postZoomChanged(clampVal(curZoom,MIN_SCALE,MAX_SCALE),true);
  }
  function finishPinch(remainingTouch){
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
    if(!hadMoved){
      settleZoomState(true);
      return;
    }
    var targetScale=clampVal(curZoom,MIN_SCALE,MAX_SCALE);
    if(targetScale<=ZOOM_EPS)targetScale=MIN_SCALE;
    var mp=maxPanFor(targetScale);
    var targetX=clampVal(panX,0,mp.x);
    var targetY=clampVal(panY,0,mp.y);
    var needSpring=Math.abs(targetScale-curZoom)>0.001||Math.abs(targetX-panX)>0.5||Math.abs(targetY-panY)>0.5;
    if(needSpring){
      animateTo(targetScale,targetX,targetY,220,true);
    }else if(targetScale<=ZOOM_EPS){
      panX=targetX;
      panY=targetY;
      exitZoomMode();
      postZoomChanged(1,false);
    }else{
      curZoom=targetScale;
      panX=targetX;
      panY=targetY;
      applyTransform(false);
      postZoomChanged(curZoom,false);
      if(remainingTouch){
        var rx=remainingTouch.screenX||0,ry=remainingTouch.screenY||0;
        panTracking=true;
        panMoved=false;
        tapStartX=rx;
        tapStartY=ry;
        panStartScreenX=rx;
        panStartScreenY=ry;
        panStartPanX=panX;
        panStartPanY=panY;
        panLastScreenX=rx;
        panLastScreenY=ry;
        panLastTime=nowMs();
        panVelX=0;
        panVelY=0;
      }
    }
  }
  function commitPanFrame(){
    panRaf=null;
    if(!panTracking||!panMoved||!isZoomMode)return;
    panX=panPendingX;
    panY=panPendingY;
    applyTransform(true);
  }
  function finishPan(){
    if(panRaf!==null){
      try{cancelAnimationFrame(panRaf);}catch(_){}
      if(panTracking&&panMoved)commitPanFrame();
      panRaf=null;
    }
    var didMove=panMoved;
    var vx=panVelX,vy=panVelY,lastT=panLastTime;
    panTracking=false;
    panMoved=false;
    panVelX=0;
    panVelY=0;
    if(!didMove||!isZoomMode){
      settleZoomState(false);
      return;
    }
    var mp=maxPanFor(curZoom);
    var clampedX=clampVal(panX,0,mp.x);
    var clampedY=clampVal(panY,0,mp.y);
    if(Math.abs(clampedX-panX)>0.5||Math.abs(clampedY-panY)>0.5){
      animateTo(curZoom,clampedX,clampedY,220,false);
      return;
    }
    var fresh=(nowMs()-lastT)<90;
    if(fresh&&Math.hypot(vx,vy)>0.12){
      startFling(vx,vy);
    }else{
      setWillChange(false);
    }
  }
  document.addEventListener('touchstart',function(ev){
    var touches=ev.touches;
    if(!touches)return;
    if(touches.length===2){
      wasMultiTouch=true;
      lastTapTime=0;
      if(panTracking){
        if(panRaf!==null){try{cancelAnimationFrame(panRaf);}catch(_){}panRaf=null;}
        panTracking=false;
        panMoved=false;
      }
      pinchActive=true;
      pinchMoved=false;
      pinchReady=false;
      initPinch(touches[0],touches[1]);
    }else if(touches.length===1){
      if(pinchActive){
        finishPinch(touches[0]);
        return;
      }
      interruptedScaleAnim=Boolean(animState&&Math.abs(animState.targetScale-animState.startScale)>0.001);
      stopAnimations();
      wasMultiTouch=false;
      var t=touches[0];
      tapStartTime=nowMs();
      tapStartX=t.screenX||0;
      tapStartY=t.screenY||0;
      tapClientX=t.clientX||0;
      tapClientY=t.clientY||0;
      tapTarget=ev.target||null;
      tapMoved=false;
      if(isZoomMode&&curZoom>ZOOM_EPS){
        panTracking=true;
        panMoved=false;
        panStartScreenX=tapStartX;
        panStartScreenY=tapStartY;
        panStartPanX=panX;
        panStartPanY=panY;
        panLastScreenX=tapStartX;
        panLastScreenY=tapStartY;
        panLastTime=tapStartTime;
        panVelX=0;
        panVelY=0;
      }else{
        panTracking=false;
        panMoved=false;
      }
    }else if(touches.length>2){
      wasMultiTouch=true;
      if(pinchActive)finishPinch(null);
      if(panTracking)finishPan();
    }
  },{passive:true});
  document.addEventListener('touchmove',function(ev){
    var touches=ev.touches;
    if(!touches)return;
    if(touches.length===2){
      if(ev.cancelable)ev.preventDefault();
      if(!pinchActive){
        pinchActive=true;
        pinchMoved=false;
        pinchReady=false;
      }
      var t0=touches[0],t1=touches[1];
      if(!pinchReady&&!initPinch(t0,t1))return;
      var d=pinchDist(t0,t1);
      if(d<4)return;
      var rawScale=pinchStartScale*(d/pinchStartDist);
      var nextScale=applyScaleRubberband(rawScale);
      var midX=((t0.screenX||0)+(t1.screenX||0))/2;
      var midY=((t0.screenY||0)+(t1.screenY||0))/2;
      var dx=midX-pinchStartMidX;
      var dy=midY-pinchStartMidY;
      if(!pinchMoved&&Math.abs(d-pinchStartDist)<3&&Math.abs(nextScale-pinchStartScale)<0.005&&Math.hypot(dx,dy)<4)return;
      pinchMoved=true;
      var curAnchorX=pinchAnchorX+dx;
      var curAnchorY=pinchAnchorY+dy;
      var nextPanX=pinchFocalDocX-curAnchorX/nextScale;
      var nextPanY=pinchFocalDocY-curAnchorY/nextScale;
      if(nextScale>=MIN_SCALE){
        var vp=getViewport();
        var mp=maxPanFor(nextScale);
        nextPanX=applyPanRubberband(nextPanX,mp.x,nextScale,vp.vw);
        nextPanY=applyPanRubberband(nextPanY,mp.y,nextScale,vp.vh);
      }
      pinchPendingScale=nextScale;
      pinchPendingPanX=nextPanX;
      pinchPendingPanY=nextPanY;
      if(pinchRaf===null){
        pinchRaf=requestAnimationFrame(commitPinchFrame);
      }
      return;
    }
    if(touches.length===1){
      var t=touches[0];
      var sx=t.screenX||0,sy=t.screenY||0;
      if(Math.hypot(sx-tapStartX,sy-tapStartY)>=8)tapMoved=true;
      if(!isZoomMode||curZoom<=ZOOM_EPS||!panTracking)return;
      if(!panMoved){
        if(Math.hypot(sx-panStartScreenX,sy-panStartScreenY)<8)return;
        panMoved=true;
        panStartScreenX=sx;
        panStartScreenY=sy;
        panStartPanX=panX;
        panStartPanY=panY;
        panLastScreenX=sx;
        panLastScreenY=sy;
        panLastTime=nowMs();
        panVelX=0;
        panVelY=0;
      }
      if(ev.cancelable)ev.preventDefault();
      var now=nowMs();
      var dt=now-panLastTime;
      if(dt>0){
        var ivx=(sx-panLastScreenX)/dt;
        var ivy=(sy-panLastScreenY)/dt;
        panVelX=panVelX*0.35+ivx*0.65;
        panVelY=panVelY*0.35+ivy*0.65;
        panLastScreenX=sx;
        panLastScreenY=sy;
        panLastTime=now;
      }
      var pVp=getViewport();
      var pMp=maxPanFor(curZoom);
      var rawPanX=panStartPanX-(sx-panStartScreenX)/curZoom;
      var rawPanY=panStartPanY-(sy-panStartScreenY)/curZoom;
      panPendingX=applyPanRubberband(rawPanX,pMp.x,curZoom,pVp.vw);
      panPendingY=applyPanRubberband(rawPanY,pMp.y,curZoom,pVp.vh);
      if(panRaf===null){
        panRaf=requestAnimationFrame(commitPanFrame);
      }
    }
  },{passive:false});
  document.addEventListener('touchend',function(ev){
    var touches=ev.touches;
    var count=touches?touches.length:0;
    if(pinchActive&&count<2){
      finishPinch(count===1?touches[0]:null);
      return;
    }
    if(count===0){
      if(panTracking&&panMoved){
        lastTapTime=0;
        interruptedScaleAnim=false;
        finishPan();
        return;
      }
      panTracking=false;
      panMoved=false;
      var triggeredDoubleTap=false;
      if(!tapMoved&&!wasMultiTouch){
        var now=nowMs();
        if((now-tapStartTime)<300&&!isInteractiveTarget(tapTarget)){
          if(lastTapTime>0&&(now-lastTapTime)<260&&Math.hypot(tapStartX-lastTapX,tapStartY-lastTapY)<28){
            lastTapTime=0;
            triggeredDoubleTap=true;
            var vp=getViewport();
            var fx=clampVal(tapClientX,0,vp.vw);
            var fy=clampVal(tapClientY,0,vp.vh);
            if(curZoom<=1.05){
              if(!isZoomMode)enterZoomMode();
              var fDocX=panX+fx/curZoom;
              var fDocY=panY+fy/curZoom;
              var tScale=2.2;
              var mp2=maxPanFor(tScale);
              var tPanX=clampVal(fDocX-fx/tScale,0,mp2.x);
              var tPanY=clampVal(fDocY-fy/tScale,0,mp2.y);
              animateTo(tScale,tPanX,tPanY,220,true);
            }else{
              var rDocX=panX+fx/curZoom;
              var rDocY=panY+fy/curZoom;
              var mp1=maxPanFor(1);
              var rPanX=clampVal(rDocX-fx,0,mp1.x);
              var rPanY=clampVal(rDocY-fy,0,mp1.y);
              animateTo(1,rPanX,rPanY,220,true);
            }
          }else{
            lastTapTime=now;
            lastTapX=tapStartX;
            lastTapY=tapStartY;
          }
        }
      }
      if(!triggeredDoubleTap&&isZoomMode){
        settleZoomState(interruptedScaleAnim);
      }
      interruptedScaleAnim=false;
      wasMultiTouch=false;
    }
  },{passive:true});
  document.addEventListener('touchcancel',function(){
    if(pinchActive)finishPinch(null);
    if(panTracking)finishPan();
    if(isZoomMode)settleZoomState(true);
    interruptedScaleAnim=false;
    wasMultiTouch=false;
  },{passive:true});
  window.addEventListener('hv:doc-mode-changed',function(){
    clearFind();
    lastFindQuery='';
    stopAnimations();
    cancelPendingGestureRafs();
    panVelX=0;
    panVelY=0;
    if(isZoomMode){
      exitZoomMode();
    }else{
      curZoom=1;
      panX=0;
      panY=0;
      setDocZoomedAttr(false);
    }
    postZoomChanged(1,false);
  });
  window.addEventListener('resize',function(){
    if(!isZoomMode)return;
    measureDoc();
    var mp=maxPanFor(curZoom);
    panX=clampVal(panX,0,mp.x);
    panY=clampVal(panY,0,mp.y);
    applyTransform(false);
  },{passive:true});
  var scrollTimer=null;
  window.addEventListener('scroll',function(){
    if(isZoomMode){
      var de=document.documentElement;
      var sx=window.scrollX||(de&&de.scrollLeft)||0;
      var sy=window.scrollY||(de&&de.scrollTop)||0;
      if(sx!==lockedScrollX||sy!==lockedScrollY){
        lockedScrollX=sx;
        lockedScrollY=sy;
        applyTransform(Boolean(animState||flingState||pinchActive||panMoved));
      }
      return;
    }
    if(scrollTimer)return;
    scrollTimer=setTimeout(function(){
      scrollTimer=null;
      if(isZoomMode)return;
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

interface ParsedAttr {
  name: string;
  value: string;
  hasValue: boolean;
}

/**
 * Linear O(N) HTML/SVG opening-tag attribute parser that skips quoted values cleanly,
 * preventing false matches against text inside unrelated `content="..."` or `title="..."` attributes.
 */
function parseTagAttributes(rawTag: string): ParsedAttr[] {
  const attrs: ParsedAttr[] = [];
  const len = rawTag.length;
  let i = 0;

  if (i < len && rawTag.charCodeAt(i) === 60) i++; // '<'
  if (i < len && rawTag.charCodeAt(i) === 47) return attrs; // closing tag
  while (i < len) {
    const ch = rawTag.charCodeAt(i);
    if (ch <= 32 || ch === 62 || ch === 47) break;
    i++;
  }

  while (i < len) {
    while (i < len && rawTag.charCodeAt(i) <= 32) i++;
    if (i >= len) break;
    const ch = rawTag.charCodeAt(i);
    if (ch === 62) break; // '>'
    if (ch === 47) {
      // '/' before '>' or standalone slash
      i++;
      continue;
    }

    const nameStart = i;
    while (i < len) {
      const c = rawTag.charCodeAt(i);
      if (c <= 32 || c === 61 || c === 62 || c === 47) break;
      i++;
    }
    if (i === nameStart) {
      i++;
      continue;
    }
    const name = rawTag.slice(nameStart, i).toLowerCase();

    while (i < len && rawTag.charCodeAt(i) <= 32) i++;
    if (i < len && rawTag.charCodeAt(i) === 61) {
      i++; // '='
      while (i < len && rawTag.charCodeAt(i) <= 32) i++;
      if (i < len && (rawTag.charCodeAt(i) === 34 || rawTag.charCodeAt(i) === 39)) {
        const quote = rawTag.charCodeAt(i);
        i++;
        const valStart = i;
        while (i < len && rawTag.charCodeAt(i) !== quote) i++;
        const value = rawTag.slice(valStart, i);
        if (i < len && rawTag.charCodeAt(i) === quote) i++;
        attrs.push({ name, value, hasValue: true });
      } else {
        const valStart = i;
        while (i < len) {
          const c = rawTag.charCodeAt(i);
          if (c <= 32 || c === 62) break;
          if (c === 47 && (i + 1 >= len || rawTag.charCodeAt(i + 1) === 62)) break;
          i++;
        }
        attrs.push({ name, value: rawTag.slice(valStart, i), hasValue: true });
      }
    } else {
      attrs.push({ name, value: '', hasValue: false });
    }
  }

  return attrs;
}

function classifyMetaTag(
  rawTag: string
): 'viewport' | 'strip' | 'charset' | 'content-type' | 'keep' {
  const attrs = parseTagAttributes(rawTag);
  let isViewport = false;
  let hasCharset = false;
  let httpEquiv = '';

  for (const attr of attrs) {
    if (attr.name === 'name' && attr.value.trim().toLowerCase() === 'viewport') {
      isViewport = true;
    } else if (attr.name === 'http-equiv') {
      httpEquiv = attr.value.trim().toLowerCase();
    } else if (attr.name === 'charset' && attr.hasValue && attr.value.trim().length > 0) {
      hasCharset = true;
    }
  }

  if (isViewport) return 'viewport';
  if (
    httpEquiv === 'content-security-policy' ||
    httpEquiv === 'content-security-policy-report-only' ||
    httpEquiv === 'refresh'
  ) {
    return 'strip';
  }
  if (hasCharset) return 'charset';
  if (httpEquiv === 'content-type') return 'content-type';
  return 'keep';
}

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
  let modified = false;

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
        const kind = classifyMetaTag(rawTag);
        if (kind === 'viewport') {
          hasViewport = true;
          const relaxed = relaxViewportMetaTag(rawTag);
          if (relaxed !== rawTag) modified = true;
          out += relaxed;
          i = gt + 1;
          continue;
        }
        if (kind === 'strip') {
          modified = true;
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

  return { chunk: modified ? out : chunk, hasViewport };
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
      const kind = classifyMetaTag(rawTag);
      if (kind === 'viewport') {
        hasViewport = true;
        out += relaxViewportMetaTag(rawTag);
        i = gt + 1;
        continue;
      }
      // Strip residual CSP meta (expired nonces) and auto-redirect refresh meta
      if (kind === 'strip') {
        i = gt + 1;
        continue;
      }
      if (kind === 'charset') {
        out += '<meta charset="UTF-8" />';
      } else if (kind === 'content-type') {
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

function scanDoctypeEnd(html: string, start: number): number {
  const len = html.length;
  let i = start;
  let quote = 0;
  let bracketDepth = 0;
  while (i < len) {
    const ch = html.charCodeAt(i);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
    } else if (ch === 34 || ch === 39) {
      quote = ch;
    } else if (ch === 91) {
      bracketDepth++;
    } else if (ch === 93 && bracketDepth > 0) {
      bracketDepth--;
    } else if (ch === 62 && bracketDepth === 0) {
      return i + 1;
    }
    i++;
  }
  return len;
}

function findStandaloneSvgStart(rawHtml: string): number {
  const len = rawHtml.length;
  let i = 0;
  if (len > 0 && rawHtml.charCodeAt(0) === 0xfeff) i++;
  while (i < len) {
    while (i < len && (rawHtml.charCodeAt(i) <= 32 || rawHtml.charCodeAt(i) === 0xfeff)) i++;
    if (startsWithIgnoreCase(rawHtml, i, '<?')) {
      const end = rawHtml.indexOf('?>', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (startsWithIgnoreCase(rawHtml, i, '<!--')) {
      const end = rawHtml.indexOf('-->', i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (startsWithIgnoreCase(rawHtml, i, '<!doctype')) {
      let j = i + 9;
      if (j < len && rawHtml.charCodeAt(j) <= 32) {
        while (j < len && rawHtml.charCodeAt(j) <= 32) j++;
        if (startsWithIgnoreCase(rawHtml, j, 'svg')) {
          const afterSvg = rawHtml.charCodeAt(j + 3);
          if (Number.isNaN(afterSvg) || afterSvg <= 32 || afterSvg === 62 || afterSvg === 91) {
            i = scanDoctypeEnd(rawHtml, j + 3);
            continue;
          }
        }
      }
    }
    break;
  }
  if (!startsWithIgnoreCase(rawHtml, i, '<svg')) return -1;
  const after = rawHtml.charCodeAt(i + 4);
  return after <= 32 || after === 62 || after === 47 ? i : -1;
}

function isStandaloneSvg(rawHtml: string): boolean {
  return findStandaloneSvgStart(rawHtml) !== -1;
}

const SVG_UNIT_TO_PX: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

function parseSvgLengthToPx(rawVal: string): number | null {
  const trimmed = rawVal.trim();
  if (!trimmed || trimmed.includes('%')) return null;
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|pc|in|cm|mm)?$/i.exec(trimmed);
  if (!match) return null;
  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = (match[2] ?? '').toLowerCase();
  const factor = SVG_UNIT_TO_PX[unit];
  if (!factor) return null;
  const px = Math.round(num * factor * 1000) / 1000;
  return Number.isFinite(px) && px > 0 ? px : null;
}

/**
 * Ensures a standalone `<svg>` with explicit positive numeric `width` & `height` (not `%`)
 * has a `viewBox="0 0 W H"` attribute (converting physical SVG units to 96 dpi CSS px user units)
 * so responsive `max-width: 100%; height: auto` scales the vector smoothly instead of cropping it.
 */
export function ensureStandaloneSvgViewBox(svgRaw: string): string {
  const svgStart = findStandaloneSvgStart(svgRaw);
  if (svgStart === -1) return svgRaw;
  const gt = scanTagEnd(svgRaw, svgStart + 4);
  if (gt <= svgStart || svgRaw.charCodeAt(gt) !== 62) return svgRaw;

  const openTag = svgRaw.slice(svgStart, gt + 1);
  const attrs = parseTagAttributes(openTag);
  let widthRaw: string | null = null;
  let heightRaw: string | null = null;

  for (const attr of attrs) {
    if (attr.name === 'viewbox') return svgRaw;
    if (attr.name === 'width' && attr.hasValue && widthRaw === null) widthRaw = attr.value;
    if (attr.name === 'height' && attr.hasValue && heightRaw === null) heightRaw = attr.value;
  }

  if (widthRaw === null || heightRaw === null) return svgRaw;
  const width = parseSvgLengthToPx(widthRaw);
  const height = parseSvgLengthToPx(heightRaw);
  if (width === null || height === null) return svgRaw;

  let insertAt = gt;
  if (insertAt > svgStart && svgRaw.charCodeAt(insertAt - 1) === 47) {
    insertAt--;
  }
  while (insertAt > svgStart && svgRaw.charCodeAt(insertAt - 1) <= 32) {
    insertAt--;
  }

  return `${svgRaw.slice(0, insertAt)} viewBox="0 0 ${width} ${height}"${svgRaw.slice(insertAt)}`;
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
    const responsiveSvg = ensureStandaloneSvgViewBox(rawHtml);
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
${responsiveSvg}
</body>
</html>`,
    };
  }

  const htmlTag = findRealTag(rawHtml, 'html');
  const headTag = findRealTag(rawHtml, 'head');
  const isFragment = !htmlTag && !headTag && !hasDoctypeHtmlPrefix(rawHtml);

  if (isFragment) {
    const scanEnd = Math.min(rawHtml.length, 4096);
    const sanitizedLead = relaxLeadingViewportMeta(rawHtml.slice(0, scanEnd));
    const safeBody = sanitizedLead.chunk + rawHtml.slice(scanEnd);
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
${safeBody}
</body>
</html>`,
    };
  }

  if (headTag) {
    const closeHeadTag = findRealTag(rawHtml, 'head', headTag.end, true);
    const closeHeadStart = closeHeadTag ? closeHeadTag.start : -1;
    if (closeHeadStart !== -1) {
      const processed = processHeadInner(rawHtml.slice(headTag.end, closeHeadStart));
      const inject = `\n<meta charset="UTF-8" />\n${cspMeta}\n${processed.hasViewport ? '' : `${viewportMeta}\n`}${SANDBOX_SHIM_SCRIPT}\n`;
      return {
        isFragment: false,
        normalizedHtml:
          rawHtml.slice(0, headTag.end) + inject + processed.headBody + rawHtml.slice(closeHeadStart),
      };
    }

    const scanEnd = Math.min(rawHtml.length, headTag.end + 4096);
    const leading = relaxLeadingViewportMeta(rawHtml.slice(headTag.end, scanEnd));
    const inject = `\n<meta charset="UTF-8" />\n${cspMeta}\n${leading.hasViewport ? '' : `${viewportMeta}\n`}${SANDBOX_SHIM_SCRIPT}\n`;
    return {
      isFragment: false,
      normalizedHtml: rawHtml.slice(0, headTag.end) + inject + leading.chunk + rawHtml.slice(scanEnd),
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

  const scanEnd = Math.min(rawHtml.length, 4096);
  const leading = relaxLeadingViewportMeta(rawHtml.slice(0, scanEnd));
  const safeBody = leading.chunk + rawHtml.slice(scanEnd);
  return {
    isFragment: false,
    normalizedHtml: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
${cspMeta}
${leading.hasViewport ? '' : `${viewportMeta}\n`}${SANDBOX_SHIM_SCRIPT}
</head>
<body>
${safeBody}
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
