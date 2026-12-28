export type DocRenderMode = 'native' | 'mobile';

export interface DocPageMarginsPx {
  top: number;
  right: number;
  bottom: number;
  left: number;
  header?: number;
  footer?: number;
}

export interface DocPageSetup {
  widthPx: number;
  heightPx: number;
  margins: DocPageMarginsPx;
  differentFirstPage?: boolean;
}

export interface DocHeaderFooter {
  defaultHeaderHtml?: string;
  firstHeaderHtml?: string;
  defaultFooterHtml?: string;
  firstFooterHtml?: string;
}

export interface DualModeDocOptions {
  initialMode?: DocRenderMode;
  pageSetup?: DocPageSetup;
  headerFooter?: DocHeaderFooter;
  defaultFontFamily?: string;
  defaultFontSizePt?: number;
  defaultLineHeight?: number;
}

export const DEFAULT_DOC_PAGE_SETUP: DocPageSetup = {
  widthPx: 794,
  heightPx: 1123,
  margins: {
    top: 96,
    right: 96,
    bottom: 96,
    left: 96,
    header: 48,
    footer: 48,
  },
  differentFirstPage: false,
};

const DEFAULT_FALLBACK_FONTS =
  '-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",Calibri,"Segoe UI",sans-serif';

const DOC_MODE_PROBE_CHARS = 65_536;
const DOC_MODE_BODY_RE = /(<body\b[^>]*\bdata-hv-doc-mode=["'])(?:native|mobile)(["'])/i;
const DOC_MODE_HTML_CLASS_RE = /(<html\b[^>]*\bclass=["'][^"']*\bhv-mode-)(?:native|mobile)\b/i;

function escapeHtmlAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clampFinite(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function roundCssNum(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Sanitizes a CSS font-family declaration to prevent CSS / tag breakout.
 */
export function sanitizeCssFontFamily(raw?: string): string {
  if (!raw || typeof raw !== 'string') return DEFAULT_FALLBACK_FONTS;
  const cleaned = raw
    .replace(/[;{}<>\\/@*()[\]]/g, '')
    .replace(/\b(?:expression|url|javascript|import)\b/gi, '')
    .trim();
  if (!cleaned) return DEFAULT_FALLBACK_FONTS;
  const parts = cleaned
    .split(',')
    .map((p) => p.trim().replace(/^['"]+|['"]+$/g, '').trim())
    .filter((p) => p.length > 0 && p.length <= 64)
    .slice(0, 6)
    .map((p) => (/^[a-z-]+$/i.test(p) ? p : `"${p.replace(/["']/g, '')}"`));
  if (parts.length === 0) return DEFAULT_FALLBACK_FONTS;
  return `${parts.join(',')},${DEFAULT_FALLBACK_FONTS}`;
}

/**
 * Fast helper replacing `data-hv-doc-mode="native|mobile"` on `<body>` within the
 * first 64KB of rendered HTML so documents open directly in the user's preferred
 * layout mode without a 1-frame flash.
 */
export function applyDocRenderModeToHtml(html: string, mode: DocRenderMode): string {
  if (!html || typeof html !== 'string') return html;
  const safeMode: DocRenderMode = mode === 'mobile' ? 'mobile' : 'native';
  const probeLen = Math.min(html.length, DOC_MODE_PROBE_CHARS);
  const head = html.slice(0, probeLen);
  const replaced = head
    .replace(DOC_MODE_BODY_RE, `$1${safeMode}$2`)
    .replace(DOC_MODE_HTML_CLASS_RE, `$1${safeMode}`);
  if (replaced === head) return html;
  return replaced + html.slice(probeLen);
}

/**
 * Defense-in-depth sanitizer for public `headerFooter` HTML slots.
 * Prevents `</template>` breakout, script/embed/svg injection, inline `on*=` handlers,
 * and `javascript:` / non-raster `data:` URLs.
 */
export function sanitizeHeaderFooterHtml(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let out = raw;
  for (let pass = 0; pass < 4; pass++) {
    const prev = out;
    out = out
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(
        /<(?:iframe|object|embed|svg|applet|base|meta|link|form)\b[^>]*>[\s\S]*?<\/(?:iframe|object|embed|svg|applet|base|meta|link|form)\s*>/gi,
        ''
      )
      .replace(/<\/?(?:template|script|iframe|object|embed|svg|applet|base|meta|link|form)\b[^>]*>/gi, '');
    if (out === prev) break;
  }
  out = out
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /(\b(?:href|src|xlink:href)\s*=\s*)(["'])\s*(?:javascript|vbscript|data:(?!image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,))[^"']*\2/gi,
      '$1$2#$2'
    )
    .replace(/(\b(?:href|src|xlink:href)\s*=\s*)(?:javascript|vbscript):[^\s>]+/gi, '$1"#"')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(
      /url\s*\(\s*["']?\s*(?:javascript|vbscript|data:(?!image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,))[^)]*\)/gi,
      'none'
    );
  return out.trim();
}

function buildHeaderFooterTemplates(headerFooter?: DocHeaderFooter): string {
  if (!headerFooter) return '';
  const slots: Array<[string, string | undefined]> = [
    ['header-default', headerFooter.defaultHeaderHtml],
    ['header-first', headerFooter.firstHeaderHtml],
    ['footer-default', headerFooter.defaultFooterHtml],
    ['footer-first', headerFooter.firstFooterHtml],
  ];
  let out = '';
  for (const [slot, html] of slots) {
    const safeHtml = sanitizeHeaderFooterHtml(html);
    if (safeHtml.length > 0) {
      out += `<template class="hv-hf-tpl" data-slot="${slot}">${safeHtml}</template>\n`;
    }
  }
  return out;
}

const DOC_SHELL_ENGINE_SCRIPT = `<script data-hv-doc-engine>
(function(){
  var body=document.body;
  if(!body)return;
  var source=body.querySelector('.hv-doc-source');
  var stage=body.querySelector('.hv-native-stage');
  if(!source||!stage)return;

  function numAttr(val,fallback){
    var n=parseFloat(val);
    return isFinite(n)?n:fallback;
  }

  var ds=body.dataset||{};
  var pageW=Math.max(360,Math.min(1800,numAttr(ds.hvPageW,794)));
  var pageH=Math.max(420,Math.min(2400,numAttr(ds.hvPageH,1123)));
  var marT=Math.max(0,Math.min(pageH*0.42,numAttr(ds.hvMarT,96)));
  var marR=Math.max(0,Math.min(pageW*0.42,numAttr(ds.hvMarR,96)));
  var marB=Math.max(0,Math.min(pageH*0.42,numAttr(ds.hvMarB,96)));
  var marL=Math.max(0,Math.min(pageW*0.42,numAttr(ds.hvMarL,96)));
  var marHd=Math.max(0,Math.min(Math.max(0,marT-8),numAttr(ds.hvMarHd,Math.min(48,marT*0.5))));
  var marFt=Math.max(0,Math.min(Math.max(0,marB-8),numAttr(ds.hvMarFt,Math.min(48,marB*0.5))));
  var titlePg=ds.hvTitlePg==='1';
  var maxBodyH=Math.max(120,pageH-marT-marB);
  var MAX_PAGES=240;
  var OVERFLOW_TOL=4;

  var currentMode=ds.hvDocMode==='mobile'?'mobile':'native';
  var builtNative=false;
  var pageEntries=[];
  var scaleRaf=null;
  var repaginateCount=0;
  var MAX_REPAGINATE_PASSES=3;
  var repaginateTimer=null;

  function syncHtmlModeClass(mode){
    var de=document.documentElement;
    if(!de||!de.classList)return;
    if(mode==='native'){
      de.classList.add('hv-mode-native');
      de.classList.remove('hv-mode-mobile');
    }else{
      de.classList.add('hv-mode-mobile');
      de.classList.remove('hv-mode-native');
    }
  }

  function readTemplateHtml(slot){
    var tpl=body.querySelector('template.hv-hf-tpl[data-slot="'+slot+'"]');
    return tpl?(tpl.innerHTML||''):'';
  }

  function fillFieldCounters(root,pageNum,totalPages){
    if(!root||typeof root.querySelectorAll!=='function')return;
    var pNodes=root.querySelectorAll('.hv-field-page');
    for(var i=0;i<pNodes.length;i++)pNodes[i].textContent=String(pageNum);
    var nNodes=root.querySelectorAll('.hv-field-numpages');
    for(var j=0;j<nNodes.length;j++)nNodes[j].textContent=String(totalPages);
  }

  function isPageBreakNode(node){
    return node&&node.nodeType===1&&node.classList&&node.classList.contains('hv-page-break');
  }

  function findSplittableTable(el){
    if(!el||el.nodeType!==1)return null;
    if(el.tagName==='TABLE'&&!(el.classList&&el.classList.contains('hv-matrix'))){
      return {isWrapped:false,wrap:null,table:el};
    }
    if(el.classList&&el.classList.contains('hv-table-wrap')){
      var tbl=el.querySelector('table:not(.hv-matrix)');
      if(tbl)return {isWrapped:true,wrap:el,table:tbl};
    }
    return null;
  }

  function collectTableRows(table){
    var rows=[];
    var children=table.children||[];
    for(var i=0;i<children.length;i++){
      var c=children[i];
      if(c.tagName==='TBODY'){
        var trs=c.children||[];
        for(var j=0;j<trs.length;j++){
          if(trs[j].tagName==='TR')rows.push(trs[j]);
        }
      }else if(c.tagName==='TR'){
        rows.push(c);
      }
    }
    return rows;
  }

  function createPage(){
    var slot=document.createElement('div');
    slot.className='hv-page-slot';
    var page=document.createElement('section');
    page.className='hv-native-page';
    page.style.width=pageW+'px';
    page.style.minHeight=pageH+'px';
    page.style.padding=marT+'px '+marR+'px '+marB+'px '+marL+'px';
    var bodyEl=document.createElement('div');
    bodyEl.className='hv-page-body';
    page.appendChild(bodyEl);
    slot.appendChild(page);
    stage.appendChild(slot);
    var entry={slot:slot,page:page,body:bodyEl};
    pageEntries.push(entry);
    return entry;
  }

  function bodyContentHeight(bodyEl){
    var rect=typeof bodyEl.getBoundingClientRect==='function'?bodyEl.getBoundingClientRect():null;
    var rh=rect&&rect.height?rect.height:0;
    return Math.max(bodyEl.offsetHeight||0,rh);
  }

  function hasMeaningfulContent(el){
    if(!el)return false;
    if(el.children&&el.children.length>0)return true;
    return Boolean((el.textContent||'').replace(/\\s+/g,'').length);
  }

  function groupRowspanClusters(rows){
    var clusters=[];
    var curCluster=[];
    var activeSpans=[];
    for(var i=0;i<rows.length;i++){
      var row=rows[i];
      curCluster.push(row);
      var col=0;
      var cells=row.children||[];
      for(var j=0;j<cells.length;j++){
        var cell=cells[j];
        if(cell.tagName!=='TD'&&cell.tagName!=='TH')continue;
        while(col<activeSpans.length&&activeSpans[col]>0)col++;
        var rawRs=cell.getAttribute?cell.getAttribute('rowspan'):null;
        var rs=rawRs==='0'?(rows.length-i):parseInt(rawRs||'1',10);
        var cs=parseInt((cell.getAttribute&&cell.getAttribute('colspan'))||'1',10);
        if(!isFinite(rs)||rs<1)rs=1;
        if(!isFinite(cs)||cs<1)cs=1;
        if(rs>1){
          for(var k=0;k<cs;k++){
            activeSpans[col+k]=Math.max(activeSpans[col+k]||0,rs);
          }
        }
        col+=cs;
      }
      var anyOpen=false;
      for(var s=0;s<activeSpans.length;s++){
        if(activeSpans[s]>0){
          activeSpans[s]-=1;
          if(activeSpans[s]>0)anyOpen=true;
        }
      }
      if(!anyOpen){
        clusters.push(curCluster);
        curCluster=[];
      }
    }
    if(curCluster.length>0)clusters.push(curCluster);
    return clusters;
  }

  function appendSplittableTable(info,curEntryRef){
    var rows=collectTableRows(info.table);
    var clusters=groupRowspanClusters(rows);
    if(clusters.length<=1){
      var singleClone=info.isWrapped?info.wrap.cloneNode(true):info.table.cloneNode(true);
      curEntryRef.cur.body.appendChild(singleClone);
      if(
        bodyContentHeight(curEntryRef.cur.body)>maxBodyH+OVERFLOW_TOL&&
        curEntryRef.cur.body.children.length>1&&
        pageEntries.length<MAX_PAGES
      ){
        curEntryRef.cur.body.removeChild(singleClone);
        curEntryRef.cur=createPage();
        curEntryRef.cur.body.appendChild(singleClone);
      }
      return;
    }

    var colgroup=null,thead=null,tfoot=null;
    var tblKids=info.table.children||[];
    for(var tk=0;tk<tblKids.length;tk++){
      var tc=tblKids[tk];
      if(!colgroup&&tc.tagName==='COLGROUP')colgroup=tc;
      else if(!thead&&tc.tagName==='THEAD')thead=tc;
      else if(!tfoot&&tc.tagName==='TFOOT')tfoot=tc;
    }

    function makeTableChunk(){
      var tblClone=info.table.cloneNode(false);
      if(colgroup)tblClone.appendChild(colgroup.cloneNode(true));
      if(thead)tblClone.appendChild(thead.cloneNode(true));
      var tb=document.createElement('tbody');
      tblClone.appendChild(tb);
      var root=tblClone;
      if(info.isWrapped){
        var wClone=info.wrap.cloneNode(false);
        wClone.appendChild(tblClone);
        root=wClone;
      }
      return {root:root,table:tblClone,tbody:tb,clusterCount:0};
    }

    var chunk=makeTableChunk();
    curEntryRef.cur.body.appendChild(chunk.root);

    for(var c=0;c<clusters.length;c++){
      var group=clusters[c];
      var clonedGroup=[];
      for(var g=0;g<group.length;g++){
        var rowClone=group[g].cloneNode(true);
        clonedGroup.push(rowClone);
        chunk.tbody.appendChild(rowClone);
      }
      chunk.clusterCount+=1;
      if(bodyContentHeight(curEntryRef.cur.body)<=maxBodyH+OVERFLOW_TOL){
        continue;
      }
      if(chunk.clusterCount===1){
        if(curEntryRef.cur.body.children.length>1&&pageEntries.length<MAX_PAGES){
          curEntryRef.cur.body.removeChild(chunk.root);
          curEntryRef.cur=createPage();
          curEntryRef.cur.body.appendChild(chunk.root);
        }
        continue;
      }
      if(pageEntries.length<MAX_PAGES){
        for(var rm=0;rm<clonedGroup.length;rm++){
          if(clonedGroup[rm].parentNode===chunk.tbody){
            chunk.tbody.removeChild(clonedGroup[rm]);
          }
        }
        chunk.clusterCount-=1;
        curEntryRef.cur=createPage();
        chunk=makeTableChunk();
        for(var ap=0;ap<clonedGroup.length;ap++){
          chunk.tbody.appendChild(clonedGroup[ap]);
        }
        chunk.clusterCount=1;
        curEntryRef.cur.body.appendChild(chunk.root);
      }
    }

    if(tfoot){
      var footClone=tfoot.cloneNode(true);
      chunk.table.appendChild(footClone);
      if(
        bodyContentHeight(curEntryRef.cur.body)>maxBodyH+OVERFLOW_TOL&&
        chunk.tbody.children.length>0&&
        pageEntries.length<MAX_PAGES
      ){
        chunk.table.removeChild(footClone);
        curEntryRef.cur=createPage();
        var footChunk=makeTableChunk();
        footChunk.table.appendChild(footClone);
        curEntryRef.cur.body.appendChild(footChunk.root);
      }
    }
  }

  function appendSplittableList(listEl,curEntryRef){
    var items=[];
    var kids=listEl.children||[];
    for(var i=0;i<kids.length;i++){
      if(kids[i].tagName==='LI')items.push(kids[i]);
    }
    if(items.length<=1){
      var singleList=listEl.cloneNode(true);
      curEntryRef.cur.body.appendChild(singleList);
      if(
        bodyContentHeight(curEntryRef.cur.body)>maxBodyH+OVERFLOW_TOL&&
        curEntryRef.cur.body.children.length>1&&
        pageEntries.length<MAX_PAGES
      ){
        curEntryRef.cur.body.removeChild(singleList);
        curEntryRef.cur=createPage();
        curEntryRef.cur.body.appendChild(singleList);
      }
      return;
    }

    var isOrdered=listEl.tagName==='OL';
    var baseStart=isOrdered?(parseInt(listEl.getAttribute('start')||'1',10)||1):1;

    function makeListChunk(startNum){
      var lc=listEl.cloneNode(false);
      if(isOrdered&&startNum>1)lc.setAttribute('start',String(startNum));
      return lc;
    }

    var chunk=makeListChunk(baseStart);
    curEntryRef.cur.body.appendChild(chunk);
    for(var idx=0;idx<items.length;idx++){
      var liClone=items[idx].cloneNode(true);
      chunk.appendChild(liClone);
      if(bodyContentHeight(curEntryRef.cur.body)<=maxBodyH+OVERFLOW_TOL){
        continue;
      }
      if(chunk.children.length===1){
        if(curEntryRef.cur.body.children.length>1&&pageEntries.length<MAX_PAGES){
          curEntryRef.cur.body.removeChild(chunk);
          curEntryRef.cur=createPage();
          curEntryRef.cur.body.appendChild(chunk);
        }
        continue;
      }
      if(pageEntries.length<MAX_PAGES){
        chunk.removeChild(liClone);
        curEntryRef.cur=createPage();
        chunk=makeListChunk(baseStart+idx);
        chunk.appendChild(liClone);
        curEntryRef.cur.body.appendChild(chunk);
      }
    }
  }

  function buildNativePages(){
    if(builtNative)return;
    builtNative=true;
    stage.innerHTML='';
    pageEntries=[];

    var srcImgs=source.querySelectorAll('img[loading="lazy"]');
    for(var si=0;si<srcImgs.length;si++){
      srcImgs[si].setAttribute('loading','eager');
    }

    var curRef={cur:createPage()};
    var rawNodes=Array.prototype.slice.call(source.childNodes||[]);

    for(var i=0;i<rawNodes.length;i++){
      var node=rawNodes[i];
      if(node.nodeType===3){
        var txt=(node.nodeValue||'').trim();
        if(!txt)continue;
        var pWrap=document.createElement('p');
        pWrap.textContent=txt;
        node=pWrap;
      }else if(node.nodeType!==1){
        continue;
      }

      if(isPageBreakNode(node)){
        var kind=(node.getAttribute&&node.getAttribute('data-kind'))||'explicit';
        if(hasMeaningfulContent(curRef.cur.body)&&pageEntries.length<MAX_PAGES){
          if(kind!=='rendered'||bodyContentHeight(curRef.cur.body)>=maxBodyH*0.25){
            curRef.cur=createPage();
          }
        }
        continue;
      }

      if(pageEntries.length>=MAX_PAGES){
        curRef.cur.body.appendChild(node.cloneNode(true));
        continue;
      }

      var tblInfo=findSplittableTable(node);
      if(tblInfo){
        appendSplittableTable(tblInfo,curRef);
        continue;
      }

      if(node.tagName==='UL'||node.tagName==='OL'){
        appendSplittableList(node,curRef);
        continue;
      }

      var clone=node.cloneNode(true);
      curRef.cur.body.appendChild(clone);
      if(bodyContentHeight(curRef.cur.body)>maxBodyH+OVERFLOW_TOL){
        if(curRef.cur.body.children.length>1&&pageEntries.length<MAX_PAGES){
          curRef.cur.body.removeChild(clone);
          curRef.cur=createPage();
          curRef.cur.body.appendChild(clone);
        }
      }
    }

    while(pageEntries.length>1&&!hasMeaningfulContent(pageEntries[pageEntries.length-1].body)){
      var last=pageEntries.pop();
      if(last&&last.slot&&last.slot.parentNode)last.slot.parentNode.removeChild(last.slot);
    }

    var totalPages=pageEntries.length;
    var defHd=readTemplateHtml('header-default');
    var firstHd=readTemplateHtml('header-first');
    var defFt=readTemplateHtml('footer-default');
    var firstFt=readTemplateHtml('footer-first');
    var hdMaxH=Math.max(0,marT-marHd-4);
    var ftMaxH=Math.max(0,marB-marFt-4);

    for(var p=0;p<totalPages;p++){
      var entry=pageEntries[p];
      var pageNum=p+1;
      entry.page.setAttribute('data-hv-page-num',String(pageNum));
      fillFieldCounters(entry.body,pageNum,totalPages);

      var hdHtml=p===0&&titlePg?firstHd:defHd;
      if(hdHtml&&hdHtml.trim()&&hdMaxH>=8){
        var hdEl=document.createElement('header');
        hdEl.className='hv-page-header';
        hdEl.style.top=marHd+'px';
        hdEl.style.left=marL+'px';
        hdEl.style.right=marR+'px';
        hdEl.style.maxHeight=hdMaxH+'px';
        hdEl.innerHTML=hdHtml;
        fillFieldCounters(hdEl,pageNum,totalPages);
        entry.page.insertBefore(hdEl,entry.body);
      }

      var ftHtml=p===0&&titlePg?firstFt:defFt;
      if(ftHtml&&ftHtml.trim()&&ftMaxH>=8){
        var ftEl=document.createElement('footer');
        ftEl.className='hv-page-footer';
        ftEl.style.bottom=marFt+'px';
        ftEl.style.left=marL+'px';
        ftEl.style.right=marR+'px';
        ftEl.style.maxHeight=ftMaxH+'px';
        ftEl.innerHTML=ftHtml;
        fillFieldCounters(ftEl,pageNum,totalPages);
        entry.page.appendChild(ftEl);
      }
    }

    var imgs=stage.querySelectorAll('img');
    for(var k=0;k<imgs.length;k++){
      var im=imgs[k];
      if(im.getAttribute('loading')==='lazy'){
        im.setAttribute('loading','eager');
      }
      if(!im.complete){
        im.addEventListener('load',handleNativeImageLoad,{once:true});
        im.addEventListener('error',scheduleFitScale,{once:true});
      }
    }
  }

  function hasOverflowingNativePage(){
    for(var i=0;i<pageEntries.length;i++){
      var e=pageEntries[i];
      if(
        bodyContentHeight(e.body)>maxBodyH+OVERFLOW_TOL||
        (e.page.offsetHeight||0)>pageH+OVERFLOW_TOL
      ){
        return true;
      }
    }
    return false;
  }

  function handleNativeImageLoad(){
    scheduleFitScale();
    if(currentMode!=='native'||!builtNative)return;
    if(repaginateCount>=MAX_REPAGINATE_PASSES)return;
    if(!hasOverflowingNativePage())return;
    if(repaginateTimer!==null)clearTimeout(repaginateTimer);
    repaginateTimer=setTimeout(function(){
      repaginateTimer=null;
      if(currentMode!=='native'||!builtNative)return;
      if(repaginateCount>=MAX_REPAGINATE_PASSES)return;
      var de=document.documentElement;
      if(de&&de.dataset&&de.dataset.hvZoomed==='true')return;
      if(!hasOverflowingNativePage())return;
      var prevH=Math.max((de&&de.scrollHeight)||0,body.scrollHeight||0);
      var prevMax=Math.max(1,prevH-(window.innerHeight||0));
      var ratio=Math.max(0,Math.min(1,(window.scrollY||0)/prevMax));
      repaginateCount+=1;
      builtNative=false;
      buildNativePages();
      applyFitScale();
      requestAnimationFrame(function(){
        var nextH=Math.max((de&&de.scrollHeight)||0,body.scrollHeight||0);
        var nextMax=Math.max(0,nextH-(window.innerHeight||0));
        try{window.scrollTo(0,Math.round(ratio*nextMax));}catch(_){}
      });
    },80);
  }

  function applyFitScale(){
    if(currentMode!=='native'||!builtNative)return;
    var de=document.documentElement;
    if(de&&de.dataset&&de.dataset.hvZoomed==='true')return;
    var vpW=(de&&de.clientWidth)||window.innerWidth||360;
    var fitScale=Math.min(1,Math.max(0.25,(vpW-16)/pageW));
    var scaledW=Math.ceil(pageW*fitScale);
    var useTransform=fitScale<0.999;
    var tf=useTransform?'scale('+fitScale.toFixed(6)+')':'';
    for(var i=0;i<pageEntries.length;i++){
      var e=pageEntries[i];
      var actualH=Math.max(pageH,Math.ceil(e.page.offsetHeight||pageH));
      e.slot.style.width=scaledW+'px';
      e.slot.style.height=Math.ceil(actualH*fitScale)+'px';
      e.page.style.transform=tf;
    }
  }

  function scheduleFitScale(){
    if(scaleRaf!==null)return;
    scaleRaf=requestAnimationFrame(function(){
      scaleRaf=null;
      applyFitScale();
    });
  }

  function setDocMode(nextMode){
    var target=nextMode==='mobile'?'mobile':'native';
    if(target===currentMode&&(target!=='native'||builtNative)){
      if(target==='native')applyFitScale();
      return;
    }
    try{
      window.dispatchEvent(new CustomEvent('hv:doc-mode-changed',{detail:{mode:target}}));
    }catch(_){
      try{
        var ev=document.createEvent('CustomEvent');
        ev.initCustomEvent('hv:doc-mode-changed',false,false,{mode:target});
        window.dispatchEvent(ev);
      }catch(__){}
    }
    var de=document.documentElement;
    var prevH=Math.max((de&&de.scrollHeight)||0,body.scrollHeight||0);
    var prevMax=Math.max(1,prevH-(window.innerHeight||0));
    var scrollRatio=Math.max(0,Math.min(1,(window.scrollY||0)/prevMax));

    currentMode=target;
    if(body.dataset)body.dataset.hvDocMode=target;
    else body.setAttribute('data-hv-doc-mode',target);
    syncHtmlModeClass(target);
    stage.setAttribute('aria-hidden',target==='native'?'false':'true');
    source.setAttribute('aria-hidden',target==='native'?'true':'false');

    if(target==='native'){
      buildNativePages();
      applyFitScale();
    }else if(repaginateTimer!==null){
      clearTimeout(repaginateTimer);
      repaginateTimer=null;
    }

    requestAnimationFrame(function(){
      var nextH=Math.max((de&&de.scrollHeight)||0,body.scrollHeight||0);
      var nextMax=Math.max(0,nextH-(window.innerHeight||0));
      try{window.scrollTo(0,Math.round(scrollRatio*nextMax));}catch(_){}
    });
  }

  syncHtmlModeClass(currentMode);
  stage.setAttribute('aria-hidden',currentMode==='native'?'false':'true');
  source.setAttribute('aria-hidden',currentMode==='native'?'true':'false');

  if(currentMode==='native'){
    buildNativePages();
    applyFitScale();
  }

  window.addEventListener('message',function(ev){
    if(ev.source!==window.parent)return;
    var d=ev.data;
    if(!d||typeof d!=='object')return;
    if(d.type==='hv:set-doc-mode'&&(d.mode==='native'||d.mode==='mobile')){
      setDocMode(d.mode);
    }
  });

  window.addEventListener('resize',function(){
    if(currentMode!=='native'||!builtNative)return;
    var de=document.documentElement;
    if(de&&de.dataset&&de.dataset.hvZoomed==='true')return;
    scheduleFitScale();
  },{passive:true});
})();
</script>`;

export function wrapDualModeDocumentHtml(
  title: string,
  bodyHtml: string,
  badgeLabel: 'DOC' | 'DOCX',
  options?: DualModeDocOptions,
  rendererVersion = 3
): string {
  const safeTitle = escapeHtmlAttr(title || '文档');
  const initialMode: DocRenderMode = options?.initialMode === 'mobile' ? 'mobile' : 'native';

  const setup = options?.pageSetup ?? DEFAULT_DOC_PAGE_SETUP;
  const pageW = roundCssNum(clampFinite(setup.widthPx, DEFAULT_DOC_PAGE_SETUP.widthPx, 360, 1800), 1);
  const pageH = roundCssNum(clampFinite(setup.heightPx, DEFAULT_DOC_PAGE_SETUP.heightPx, 420, 2400), 1);
  const rawMar = setup.margins ?? DEFAULT_DOC_PAGE_SETUP.margins;
  const marT = roundCssNum(clampFinite(rawMar.top, 96, 0, pageH * 0.42), 1);
  const marR = roundCssNum(clampFinite(rawMar.right, 96, 0, pageW * 0.42), 1);
  const marB = roundCssNum(clampFinite(rawMar.bottom, 96, 0, pageH * 0.42), 1);
  const marL = roundCssNum(clampFinite(rawMar.left, 96, 0, pageW * 0.42), 1);
  const marHd = roundCssNum(
    clampFinite(rawMar.header, Math.min(48, Math.max(0, marT * 0.5)), 0, Math.max(0, marT - 8)),
    1
  );
  const marFt = roundCssNum(
    clampFinite(rawMar.footer, Math.min(48, Math.max(0, marB * 0.5)), 0, Math.max(0, marB - 8)),
    1
  );
  const titlePg = setup.differentFirstPage ? '1' : '0';

  const docFont = sanitizeCssFontFamily(options?.defaultFontFamily);
  const docFsPt = roundCssNum(clampFinite(options?.defaultFontSizePt, 10.5, 6, 48), 2);
  const docLh = roundCssNum(clampFinite(options?.defaultLineHeight, 1.5, 1.0, 3.0), 2);

  const hfTemplates = buildHeaderFooterTemplates(options?.headerFooter);
  const contentHtml =
    bodyHtml || '<div class="hv-doc-empty">该文档正文为空，可点击下方「其他应用」查看原文件。</div>';

  return `<!doctype html>
<html lang="zh-CN" class="hv-mode-${initialMode}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<meta name="hv-doc-ver" content="${rendererVersion}" />
<title>${safeTitle}</title>
<style data-hv-doc-style>
:root{
  --hv-page-w:${pageW}px;
  --hv-page-h:${pageH}px;
  --hv-mar-t:${marT}px;
  --hv-mar-r:${marR}px;
  --hv-mar-b:${marB}px;
  --hv-mar-l:${marL}px;
  --hv-mar-hd:${marHd}px;
  --hv-mar-ft:${marFt}px;
  --hv-doc-font:${docFont};
  --hv-doc-fs-pt:${docFsPt};
  --hv-doc-lh:${docLh};
}
*,*::before,*::after{box-sizing:border-box}
html,body{min-height:100%}
html{-webkit-text-size-adjust:100%;background:#eef2f6}
html.hv-mode-mobile{background:#f3f4f6}
html.hv-mode-native{background:#eef2f6}
body{margin:0;min-height:100vh;color:#18181b;font-family:var(--hv-doc-font)}

/* Mode Visibility */
body[data-hv-doc-mode="native"]{background:#eef2f6;padding:10px 0 36px}
body[data-hv-doc-mode="native"] .hv-doc-source{display:none}
body[data-hv-doc-mode="native"] .hv-native-stage{display:flex}
body[data-hv-doc-mode="mobile"]{background:#f3f4f6;padding:14px 10px 56px;font-size:15.5px;line-height:1.78;word-break:break-word;overflow-wrap:anywhere}
body[data-hv-doc-mode="mobile"] .hv-doc-source{display:block}
body[data-hv-doc-mode="mobile"] .hv-native-stage{display:none}
@media (min-width:640px){
  body[data-hv-doc-mode="native"]{padding:20px 0 48px}
  body[data-hv-doc-mode="mobile"]{padding:28px 24px 68px;font-size:16px}
}

/* ============================================================
   SHARED SEMANTIC ELEMENTS (Both Native & Mobile)
   ============================================================ */
.hv-align-left{text-align:left}
.hv-align-center{text-align:center}
.hv-align-right{text-align:right}
.hv-align-justify{text-align:justify;text-justify:inter-ideograph}
.hv-doc-paper mark,.hv-native-page mark{background:#fef08a;color:#18181b;padding:0.04em 0.18em;border-radius:3px}
.hv-doc-paper sup,.hv-doc-paper sub,.hv-native-page sup,.hv-native-page sub{font-size:0.75em;line-height:0;position:relative;vertical-align:baseline}
.hv-doc-paper sup,.hv-native-page sup{top:-0.42em}
.hv-doc-paper sub,.hv-native-page sub{bottom:-0.22em}
.hv-doc-paper a,.hv-native-page a{color:#2563eb;text-decoration:underline;text-underline-offset:2px}
.hv-doc-paper code,.hv-native-page code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.88em;background:#f4f4f5;padding:1px 4px;border-radius:4px}
.hv-doc-paper pre code,.hv-native-page pre code{background:transparent;padding:0}
.hv-doc-empty{padding:40px 12px;text-align:center;color:#71717a;font-size:14.5px}
.hv-doc-note{margin-bottom:14px;padding:10px 12px;border-radius:10px;background:#eff6ff;color:#1e40af;font-size:13px;line-height:1.5}

/* Tab-stop / TOC rows */
.hv-tab-row{display:flex;align-items:baseline;gap:6px;width:100%}
.hv-tab-left{flex:0 1 auto;min-width:0}
.hv-tab-leader{flex:1 1 16px;min-width:12px;height:0.85em;align-self:baseline}
.hv-leader-dot{border-bottom:1.5px dotted rgba(24,24,27,0.38)}
.hv-leader-hyphen{border-bottom:1.5px dashed rgba(24,24,27,0.35)}
.hv-leader-underscore{border-bottom:1px solid rgba(24,24,27,0.38)}
.hv-leader-none{border-bottom:none}
.hv-tab-right{flex:0 0 auto;white-space:nowrap;text-align:right;text-indent:0;font-variant-numeric:tabular-nums}
.hv-tab-gap{display:inline-block;min-width:2em}

/* OMML Math (Shared) */
.hv-math-block{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch;text-align:center;margin:0.85em 0;padding:10px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-family:"Cambria Math","STIX Two Math","Times New Roman","Noto Serif SC",Georgia,serif;font-size:1.08em;line-height:1.55;color:#0f172a}
.hv-math-inline{display:inline-flex;flex-wrap:wrap;align-items:baseline;vertical-align:baseline;font-family:"Cambria Math","STIX Two Math","Times New Roman","Noto Serif SC",Georgia,serif;font-size:1.03em;padding:0 2px;line-height:1.3;color:#0f172a}
.hv-math-var{font-style:italic}
.hv-frac{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 0.18em;font-size:0.9em;line-height:1.18}
.hv-frac-num{display:block;padding:0 0.24em 0.1em;border-bottom:1.2px solid currentColor;text-align:center}
.hv-frac-den{display:block;padding:0.1em 0.24em 0;text-align:center}
.hv-frac-nobar .hv-frac-num{border-bottom:none}
.hv-rad{display:inline-flex;align-items:stretch;vertical-align:middle;margin:0 0.12em}
.hv-rad-deg{font-size:0.68em;align-self:flex-start;margin-right:-0.12em;margin-top:-0.12em;line-height:1;position:static}
.hv-rad-sign{font-size:1.16em;line-height:1;padding-right:1px;align-self:center}
.hv-rad-body{display:inline-flex;align-items:baseline;border-top:1.2px solid currentColor;padding:0.08em 0.22em 0}
.hv-nary{display:inline-flex;align-items:center;vertical-align:middle;margin:0 0.15em}
.hv-nary-op-wrap{display:inline-flex;flex-direction:column;align-items:center;line-height:1;margin-right:0.2em}
.hv-nary-op{font-size:1.38em;line-height:1}
.hv-nary-sup,.hv-nary-sub{font-size:0.68em;line-height:1.15}
.hv-nary-body{display:inline-flex;align-items:baseline}
.hv-subsup{display:inline-flex;flex-direction:column;vertical-align:middle;font-size:0.72em;line-height:1.08;margin-left:0.08em;text-align:left}
.hv-subsup-sup,.hv-subsup-sub{display:block}
.hv-delim{display:inline-flex;align-items:center;vertical-align:baseline}
.hv-delim-chr{font-size:1.08em;padding:0 0.06em;line-height:1}
table.hv-matrix{display:inline-table;width:auto;min-width:0;border-collapse:collapse;vertical-align:middle;margin:0 0.15em;background:transparent}
table.hv-matrix td{border:none!important;background:transparent!important;padding:2px 7px!important;text-align:center;vertical-align:middle;min-width:0!important}
.hv-acc{display:inline-flex;flex-direction:column;align-items:center;vertical-align:baseline;line-height:1}
.hv-acc-mark{font-size:0.76em;line-height:0.72;margin-bottom:-0.02em}
.hv-acc-base{display:inline-block}
.hv-lim{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;line-height:1.1;margin:0 0.14em}
.hv-lim-sub,.hv-lim-sup{font-size:0.7em;line-height:1.1}
.hv-bar-top{display:inline-block;border-top:1.15px solid currentColor;padding-top:0.05em}
.hv-bar-bot{display:inline-block;border-bottom:1.15px solid currentColor;padding-bottom:0.05em}
.hv-eqarr{display:inline-flex;flex-direction:column;align-items:flex-start;vertical-align:middle;gap:0.25em}
.hv-eqarr-row{display:block}
.hv-math-box{display:inline-flex;align-items:baseline;border:1px solid currentColor;padding:0.08em 0.25em;border-radius:3px}

/* ============================================================
   NATIVE MODE (原版排版 — True Word A4/Letter Paginated Sheet)
   ============================================================ */
.hv-native-stage{flex-direction:column;align-items:center;gap:12px;width:100%}
@media (min-width:640px){.hv-native-stage{gap:18px}}
.hv-page-slot{position:relative;flex:0 0 auto;overflow:visible}
.hv-native-page{
  position:relative;
  width:var(--hv-page-w,794px);
  min-height:var(--hv-page-h,1123px);
  background:#ffffff;
  border-radius:6px;
  box-shadow:0 2px 10px rgba(15,23,42,0.07),0 0 0 1px rgba(15,23,42,0.05);
  transform-origin:0 0;
  color:#18181b;
  font-family:var(--hv-doc-font);
  font-size:calc(var(--hv-doc-fs-pt,10.5) * 1pt);
  line-height:var(--hv-doc-lh,1.5);
  overflow-wrap:break-word;
  word-break:break-word;
}
.hv-page-body{display:flow-root;width:100%}
.hv-page-header,.hv-page-footer{
  position:absolute;
  overflow:hidden;
  font-size:9pt;
  line-height:1.35;
  color:#64748b;
}
.hv-page-header p,.hv-page-footer p{margin:0 0 2pt}
.hv-page-header p:last-child,.hv-page-footer p:last-child{margin-bottom:0}
.hv-page-header img,.hv-page-footer img{max-height:100%;max-width:100%;height:auto;display:inline-block;margin:0;border-radius:0}

.hv-native-page h1,.hv-native-page h2,.hv-native-page h3,.hv-native-page h4,.hv-native-page h5,.hv-native-page h6{color:#09090b;line-height:1.3;font-weight:700;margin:12pt 0 5pt}
.hv-native-page h1{font-size:18pt;margin:14pt 0 6pt}
.hv-native-page h1.hv-doc-title{font-size:20pt;text-align:center;margin:4pt 0 6pt}
.hv-native-page .hv-doc-subtitle{font-size:12pt;color:#52525b;text-align:center;margin:0 0 12pt}
.hv-native-page h2{font-size:14pt}
.hv-native-page h3{font-size:12pt}
.hv-native-page h4{font-size:11pt}
.hv-native-page h5,.hv-native-page h6{font-size:10.5pt;color:#3f3f46}
.hv-native-page p{margin:0 0 6pt}
.hv-native-page p:last-child{margin-bottom:0}
.hv-native-page ul,.hv-native-page ol{margin:0 0 6pt;padding-left:22pt}
.hv-native-page ul ul,.hv-native-page ol ol,.hv-native-page ul ol,.hv-native-page ol ul{margin:2pt 0}
.hv-native-page li{margin:2pt 0;line-height:1.48}
.hv-native-page li>p{margin:0 0 2pt}
.hv-native-page blockquote{margin:6pt 0;padding:6pt 10pt;border-left:3px solid #2563eb;background:#f8fafc;color:#3f3f46}
.hv-native-page blockquote.hv-quote-intense{border-left-color:#1d4ed8;background:#eff6ff;color:#1e3a8a;font-style:italic}
.hv-native-page .hv-para-box{padding:6pt 10pt;margin-top:6pt;margin-bottom:8pt;border-radius:2px}
.hv-native-page .hv-para-box>p:first-child{margin-top:0}
.hv-native-page .hv-para-box>p:last-child{margin-bottom:0}
.hv-native-page .hv-has-bdr-b{padding-bottom:4pt}
.hv-native-page .hv-textbox{margin:6pt 0;padding:8pt 10pt;border:1px solid #cbd5e1;border-left:3px solid #3b82f6;background:#f8fafc;border-radius:3px;font-size:0.95em}
.hv-native-page .hv-textbox p:last-child{margin-bottom:0}
.hv-native-page pre,.hv-native-page .hv-code-block{overflow-x:auto;padding:8pt 10pt;border-radius:4px;background:#f4f4f5;border:1px solid #e4e4e7;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:9.5pt;line-height:1.45;margin:6pt 0;white-space:pre-wrap;word-break:break-word}
.hv-native-page hr{border:none;border-top:1px solid #cbd5e1;margin:10pt 0}
.hv-native-page img{max-width:100%;height:auto;display:block;margin:6pt auto}
.hv-native-page .hv-math-block{padding:7pt 10pt;margin:6pt 0;border-radius:4px}

/* Native Tables */
.hv-native-page .hv-table-wrap{width:100%;margin:6pt 0;overflow-x:auto}
.hv-native-page table:not(.hv-matrix){width:100%;border-collapse:collapse;margin:0;font-size:inherit;line-height:1.38}
.hv-native-page>table:not(.hv-matrix),.hv-native-page .hv-page-body>table:not(.hv-matrix){margin:6pt 0}
.hv-native-page table:not(.hv-matrix) th,.hv-native-page table:not(.hv-matrix) td{padding:4px 7px;text-align:left;vertical-align:top;overflow-wrap:break-word;word-break:normal}
.hv-native-page table:not(.hv-matrix):not(.hv-tbl-explicit-borders) th,.hv-native-page table:not(.hv-matrix):not(.hv-tbl-explicit-borders) td{border:1px solid #cbd5e1}
.hv-native-page table:not(.hv-matrix):not(.hv-tbl-explicit-borders) th:not([style*="background"]){background:#f1f5f9;color:#0f172a;font-weight:600}
.hv-native-page table.hv-tbl-explicit-borders th,.hv-native-page table.hv-tbl-explicit-borders td{border:none}
.hv-native-page table:not(.hv-matrix) th{font-weight:600}
.hv-native-page td p,.hv-native-page th p{margin:0 0 2pt}
.hv-native-page td p:last-child,.hv-native-page th p:last-child{margin-bottom:0}
.hv-native-page .hv-cell-short,.hv-native-page .hv-cell-nowrap{white-space:nowrap;word-break:keep-all}

/* Exact Word typography & spacing overrides inside Native Page (placed AFTER base/component rules with higher specificity) */
body[data-hv-doc-mode="native"] .hv-native-page [style*="--hv-fs-pt"]{font-size:calc(var(--hv-fs-pt) * 1pt)}
body[data-hv-doc-mode="native"] .hv-native-page [style*="--hv-ind-l"]{margin-left:var(--hv-ind-l)}
body[data-hv-doc-mode="native"] .hv-native-page [style*="--hv-ind-r"]{margin-right:var(--hv-ind-r)}
body[data-hv-doc-mode="native"] .hv-native-page [style*="--hv-ind-fl"]{text-indent:var(--hv-ind-fl)}
body[data-hv-doc-mode="native"] .hv-native-page [style*="--hv-sp-b"]{margin-top:var(--hv-sp-b)}
body[data-hv-doc-mode="native"] .hv-native-page [style*="--hv-sp-a"]{margin-bottom:var(--hv-sp-a)}
body[data-hv-doc-mode="native"] .hv-native-page [style*="--hv-lh"]{line-height:var(--hv-lh)}

/* ============================================================
   MOBILE MODE (大字版 / 手机阅读版 — Comfortable High-Fidelity Reflow)
   ============================================================ */
.hv-doc-paper{max-width:820px;margin:0 auto;background:#ffffff;border:1px solid rgba(24,24,27,0.06);border-radius:14px;padding:22px 18px 38px;box-shadow:0 1px 3px rgba(0,0,0,0.05),0 10px 28px rgba(0,0,0,0.04)}
@media (min-width:640px){.hv-doc-paper{padding:40px 46px 54px}}

.hv-doc-paper h1,.hv-doc-paper h2,.hv-doc-paper h3,.hv-doc-paper h4,.hv-doc-paper h5,.hv-doc-paper h6{color:#09090b;line-height:1.36;margin:1.2em 0 0.5em;font-weight:700;letter-spacing:-0.01em}
.hv-doc-paper h1{font-size:1.48em;margin-top:0.25em}
.hv-doc-paper h1:not(.hv-doc-title):not(.hv-has-bdr-b){padding-bottom:0.28em;border-bottom:1px solid #f1f5f9}
.hv-doc-paper h1.hv-doc-title{font-size:1.58em;text-align:center;border-bottom:none;margin-bottom:0.35em}
.hv-doc-paper .hv-doc-subtitle{font-size:1.05em;color:#52525b;text-align:center;margin:0 0 1.2em}
.hv-doc-paper h2{font-size:1.26em}
.hv-doc-paper h3{font-size:1.12em}
.hv-doc-paper h4{font-size:1.03em}
.hv-doc-paper h5,.hv-doc-paper h6{font-size:0.96em;color:#3f3f46}
.hv-doc-paper p{margin:0 0 0.78em}
.hv-doc-paper p:last-child{margin-bottom:0}
.hv-doc-paper ul,.hv-doc-paper ol{margin:0 0 0.85em;padding-left:1.55em}
.hv-doc-paper ul ul,.hv-doc-paper ol ol,.hv-doc-paper ul ol,.hv-doc-paper ol ul{margin:0.2em 0 0.25em}
.hv-doc-paper li{margin:0.22em 0;line-height:1.7}
.hv-doc-paper li>p{margin:0 0 0.35em}
.hv-doc-paper blockquote{margin:0.95em 0;padding:0.65em 1em;border-left:3.5px solid #2563eb;background:#f8fafc;color:#3f3f46;border-radius:0 8px 8px 0}
.hv-doc-paper blockquote.hv-quote-intense{border-left-color:#1d4ed8;background:#eff6ff;color:#1e3a8a;font-style:italic}
.hv-doc-paper .hv-para-box{padding:10px 14px;margin:0.8em 0;border-radius:6px}
.hv-doc-paper .hv-para-box>p:first-child{margin-top:0}
.hv-doc-paper .hv-para-box>p:last-child{margin-bottom:0}
.hv-doc-paper .hv-has-bdr-b{padding-bottom:0.32em}
.hv-doc-paper img{max-width:100%;height:auto;display:block;margin:12px auto;border-radius:6px}
.hv-doc-paper pre,.hv-doc-paper .hv-code-block{overflow-x:auto;padding:12px 14px;border-radius:8px;background:#f4f4f5;border:1px solid #e4e4e7;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13.5px;line-height:1.55;margin:0.9em 0;white-space:pre-wrap;word-break:break-word}
.hv-doc-paper hr{border:none;border-top:1px solid #e4e4e7;margin:1.4em 0}
.hv-doc-paper .hv-page-break{border:none;border-top:1px dashed #cbd5e1;margin:1.5em 0;height:0}
.hv-doc-paper .hv-page-break[data-kind="rendered"]{display:none}
.hv-doc-paper .hv-textbox{margin:0.9em 0;padding:12px 14px;border:1px solid #cbd5e1;border-left:3.5px solid #3b82f6;background:#f8fafc;border-radius:8px;font-size:0.95em}
.hv-doc-paper .hv-textbox p:last-child{margin-bottom:0}

/* Mobile Tables (Preserving explicit Word borders + preventing narrow CJK 1-char wraps) */
.hv-doc-paper .hv-table-wrap{width:100%;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;margin:1em 0;border-radius:8px;border:1px solid #e4e4e7;background:linear-gradient(to right,#ffffff 25%,rgba(255,255,255,0)),linear-gradient(to left,#ffffff 25%,rgba(255,255,255,0)) 100% 0,radial-gradient(farthest-side at 0 50%,rgba(0,0,0,0.08),rgba(0,0,0,0)),radial-gradient(farthest-side at 100% 50%,rgba(0,0,0,0.08),rgba(0,0,0,0)) 100% 0;background-repeat:no-repeat;background-size:28px 100%,28px 100%,10px 100%,10px 100%;background-attachment:local,local,scroll,scroll}
.hv-doc-paper .hv-table-wrap:has(.hv-tbl-explicit-borders){border:none;border-radius:0}
.hv-doc-paper .hv-table-wrap table{width:100%;min-width:100%;display:table;border-collapse:collapse;margin:0;font-size:14px;line-height:1.55}
.hv-doc-paper>table:not(.hv-matrix){width:100%;max-width:100%;display:block;overflow-x:auto;border-collapse:collapse;margin:1em 0;font-size:14px;line-height:1.55}
.hv-doc-paper table:not(.hv-matrix) th,.hv-doc-paper table:not(.hv-matrix) td{padding:7px 10px;text-align:left;vertical-align:top;min-width:56px;overflow-wrap:break-word;word-break:normal}
.hv-doc-paper table:not(.hv-matrix):not(.hv-tbl-explicit-borders) th,.hv-doc-paper table:not(.hv-matrix):not(.hv-tbl-explicit-borders) td{border:1px solid #d4d4d8}
.hv-doc-paper .hv-table-wrap table:not(.hv-tbl-explicit-borders) tr:first-child th,.hv-doc-paper .hv-table-wrap table:not(.hv-tbl-explicit-borders) tr:first-child td{border-top:none}
.hv-doc-paper .hv-table-wrap table:not(.hv-tbl-explicit-borders) tr:last-child th,.hv-doc-paper .hv-table-wrap table:not(.hv-tbl-explicit-borders) tr:last-child td{border-bottom:none}
.hv-doc-paper .hv-table-wrap table:not(.hv-tbl-explicit-borders) tr th:first-child,.hv-doc-paper .hv-table-wrap table:not(.hv-tbl-explicit-borders) tr td:first-child{border-left:none}
.hv-doc-paper .hv-table-wrap table:not(.hv-tbl-explicit-borders) tr th:last-child,.hv-doc-paper .hv-table-wrap table:not(.hv-tbl-explicit-borders) tr td:last-child{border-right:none}
.hv-doc-paper table:not(.hv-matrix):not(.hv-tbl-explicit-borders) th:not([style*="background"]){background:#f1f5f9;color:#0f172a;font-weight:600}
.hv-doc-paper table:not(.hv-matrix):not(.hv-tbl-explicit-borders) tbody tr:nth-child(even) td:not([style*="background"]){background:#fafafa}
.hv-doc-paper table.hv-tbl-explicit-borders th,.hv-doc-paper table.hv-tbl-explicit-borders td{border:none}
.hv-doc-paper table:not(.hv-matrix) th{font-weight:600}
.hv-doc-paper td p,.hv-doc-paper th p{margin:0.15em 0}
.hv-doc-paper td p:first-child,.hv-doc-paper th p:first-child{margin-top:0}
.hv-doc-paper td p:last-child,.hv-doc-paper th p:last-child{margin-bottom:0}
.hv-doc-paper .hv-cell-short,.hv-doc-paper .hv-cell-nowrap{white-space:nowrap;word-break:keep-all;min-width:max-content}

/* Proportional clamped typography, indents & spacing overrides in Mobile (placed AFTER base/component rules with higher specificity) */
body[data-hv-doc-mode="mobile"] .hv-doc-source [style*="--hv-fs-pt"]{font-size:clamp(13.5px,calc(15.5px + (var(--hv-fs-pt,10.5) - 10.5) * 0.72px),24px)}
body[data-hv-doc-mode="mobile"] .hv-doc-source table:not(.hv-matrix) [style*="--hv-fs-pt"]{font-size:clamp(12.5px,calc(14px + (var(--hv-fs-pt,10) - 10) * 0.55px),20px)}
body[data-hv-doc-mode="mobile"] .hv-doc-source [style*="--hv-ind-l"]{margin-left:clamp(0px,calc(var(--hv-ind-l,0px) * 0.65),36px)}
body[data-hv-doc-mode="mobile"] .hv-doc-source [style*="--hv-ind-r"]{margin-right:clamp(0px,calc(var(--hv-ind-r,0px) * 0.55),24px)}
body[data-hv-doc-mode="mobile"] .hv-doc-source [style*="--hv-ind-fl"]{text-indent:clamp(-20px,var(--hv-ind-fl,0px),32px)}
body[data-hv-doc-mode="mobile"] .hv-doc-source [style*="--hv-sp-b"]{margin-top:clamp(0px,var(--hv-sp-b,0px),28px)}
body[data-hv-doc-mode="mobile"] .hv-doc-source [style*="--hv-sp-a"]{margin-bottom:clamp(0px,var(--hv-sp-a,8px),24px)}
body[data-hv-doc-mode="mobile"] .hv-doc-source [style*="--hv-lh"]{line-height:clamp(1.42,var(--hv-lh,1.75),2.15)}
</style>
</head>
<body data-hv-format="${badgeLabel.toLowerCase()}" data-hv-doc-ver="${rendererVersion}" data-hv-doc-mode="${initialMode}" data-hv-page-w="${pageW}" data-hv-page-h="${pageH}" data-hv-mar-t="${marT}" data-hv-mar-r="${marR}" data-hv-mar-b="${marB}" data-hv-mar-l="${marL}" data-hv-mar-hd="${marHd}" data-hv-mar-ft="${marFt}" data-hv-title-pg="${titlePg}">
<article class="hv-doc-paper hv-doc-source">
${contentHtml}
</article>
<div class="hv-native-stage" aria-hidden="${initialMode === 'native' ? 'false' : 'true'}"></div>
${hfTemplates}${DOC_SHELL_ENGINE_SCRIPT}
</body>
</html>`;
}
