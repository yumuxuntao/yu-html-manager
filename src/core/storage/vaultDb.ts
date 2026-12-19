import { INBOX_CATEGORY_ID } from '../binding/aiRegistry';
import { normalizeHtmlForSandbox, sha256Hex } from '../html';
import type {
  AiConversationBinding,
  AppSettings,
  Category,
  HtmlContentRecord,
  HtmlDocument,
} from '../types';

const DB_NAME = 'html_vault_db';
const DB_VERSION = 2;

const STORE_META = 'meta';
const STORE_CATEGORIES = 'categories';
const STORE_BINDINGS = 'bindings';
const STORE_DOCUMENTS = 'documents';
const STORE_CONTENTS = 'contents';
const STORE_SEARCH = 'search_index';

interface SearchIndexEntry {
  docId: string;
  searchText: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  scheme: 'zen',
  colorMode: 'light',
  securityMode: 'compatible',
  defaultViewport: 'mobile',
  fallbackAliasEnabled: true,
};

interface MetaEntry<T = unknown> {
  key: string;
  value: T;
}

export interface LoadedVaultSnapshot {
  docs: HtmlDocument[];
  categories: Category[];
  bindings: AiConversationBinding[];
  settings: AppSettings;
  contentMap: Map<string, string>;
}

interface BackupPayload {
  format?: string;
  schemaVersion?: number;
  exportedAt?: number;
  settings?: Partial<AppSettings>;
  categories?: Category[];
  bindings?: AiConversationBinding[];
  documents?: HtmlDocument[];
  contents?: HtmlContentRecord[];
}

const textEncoder = new TextEncoder();

const SAMPLE_DEEPSEEK_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="theme-color" content="#4D6BFE" />
<title>季度营收交互看板 · DeepSeek</title>
<style>
  :root{--accent:#4D6BFE;--bg:#f8fafc;--card:#ffffff;--ink:#0f172a;--muted:#64748b;--line:#e2e8f0}
  *{box-sizing:border-box}
  body{margin:0;padding:18px;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--ink)}
  h1{margin:0 0 4px;font-size:20px;letter-spacing:-0.02em}
  .sub{margin:0 0 14px;font-size:12px;color:var(--muted)}
  .kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px}
  .kpi{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px}
  .kpi span{display:block;font-size:11px;color:var(--muted)}
  .kpi strong{display:block;margin-top:4px;font-size:16px;font-variant-numeric:tabular-nums}
  .panel{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:12px}
  .tabs{display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap}
  .tabs button{border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:999px;padding:5px 12px;font-size:12px;cursor:pointer}
  .tabs button.active{background:var(--accent);border-color:var(--accent);color:#fff}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}
  th{color:var(--muted);font-weight:500}
</style>
</head>
<body>
  <h1>季度营收交互看板</h1>
  <p class="sub">离线单文件 · 点击季度切换柱状图高亮与明细</p>
  <div class="kpis">
    <div class="kpi"><span>当前营收</span><strong id="kpiRev">¥482万</strong></div>
    <div class="kpi"><span>同比增速</span><strong id="kpiGrowth" style="color:#10A37F">+28.4%</strong></div>
    <div class="kpi"><span>毛利率</span><strong id="kpiMargin">64.2%</strong></div>
  </div>
  <div class="panel">
    <div class="tabs" id="qTabs"></div>
    <svg id="chart" viewBox="0 0 360 170" width="100%" height="170" aria-label="季度营收图表"></svg>
  </div>
  <div class="panel">
    <table>
      <thead><tr><th>季度</th><th>营收(万)</th><th>增速</th><th>主力渠道</th></tr></thead>
      <tbody id="rows"></tbody>
    </table>
  </div>
<script>
  var data = [
    { q:'Q1', rev:310, growth:'+16.2%', margin:'58.6%', channel:'API 订阅' },
    { q:'Q2', rev:368, growth:'+21.5%', margin:'60.4%', channel:'企业版' },
    { q:'Q3', rev:425, growth:'+24.8%', margin:'62.1%', channel:'API + 托管' },
    { q:'Q4', rev:482, growth:'+28.4%', margin:'64.2%', channel:'私有化' }
  ];
  var active = 3;
  function render(){
    var tabs = document.getElementById('qTabs');
    tabs.innerHTML = data.map(function(d,i){
      return '<button class="'+(i===active?'active':'')+'" data-i="'+i+'">'+d.q+'</button>';
    }).join('');
    Array.prototype.forEach.call(tabs.querySelectorAll('button'), function(btn){
      btn.addEventListener('click', function(){ active = Number(btn.getAttribute('data-i')); render(); });
    });
    var item = data[active];
    document.getElementById('kpiRev').textContent = '¥'+item.rev+'万';
    document.getElementById('kpiGrowth').textContent = item.growth;
    document.getElementById('kpiMargin').textContent = item.margin;
    var svg = document.getElementById('chart');
    var bars = data.map(function(d,i){
      var h = Math.round((d.rev / 520) * 118);
      var x = 28 + i * 82;
      var y = 136 - h;
      var fill = i === active ? '#4D6BFE' : '#dbe3ff';
      return '<rect x="'+x+'" y="'+y+'" width="46" height="'+h+'" rx="8" fill="'+fill+'"></rect>'
        + '<text x="'+(x+23)+'" y="'+(y-6)+'" text-anchor="middle" font-size="11" fill="#334155">'+d.rev+'</text>'
        + '<text x="'+(x+23)+'" y="156" text-anchor="middle" font-size="12" fill="#64748b">'+d.q+'</text>';
    }).join('');
    svg.innerHTML = '<line x1="16" y1="136" x2="344" y2="136" stroke="#e2e8f0" />' + bars;
    document.getElementById('rows').innerHTML = data.map(function(d,i){
      return '<tr style="'+(i===active?'background:#eef2ff;font-weight:600':'')+'"><td>'+d.q+'</td><td>¥'+d.rev+'</td><td>'+d.growth+'</td><td>'+d.channel+'</td></tr>';
    }).join('');
  }
  render();
</script>
</body>
</html>`;

const SAMPLE_CHATGPT_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="theme-color" content="#10A37F" />
<title>复利与定投计算器 · ChatGPT</title>
<style>
  :root{--accent:#10A37F;--bg:#f6faf8;--card:#fff;--ink:#10221c;--muted:#527167;--line:#d8e7e1}
  *{box-sizing:border-box}
  body{margin:0;padding:18px;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--ink)}
  h1{margin:0 0 4px;font-size:20px}
  .sub{margin:0 0 14px;font-size:12px;color:var(--muted)}
  .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:12px}
  .row{margin-bottom:12px}
  .row label{display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px}
  input[type=range]{width:100%;accent-color:var(--accent)}
  .res{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .res div{background:#eef8f4;border-radius:12px;padding:10px}
  .res span{display:block;font-size:11px;color:var(--muted)}
  .res strong{display:block;font-size:16px;margin-top:3px;font-variant-numeric:tabular-nums}
</style>
</head>
<body>
  <h1>复利与定投计算器</h1>
  <p class="sub">拖动滑块实时重算资产曲线，状态仅保存在沙箱内存内</p>
  <form class="card" onsubmit="return false">
    <div class="row"><label>每月定投 <b id="lblAmt">¥2,000</b></label><input id="amt" type="range" min="500" max="20000" step="500" value="2000" /></div>
    <div class="row"><label>年化收益率 <b id="lblRate">8.0%</b></label><input id="rate" type="range" min="1" max="15" step="0.5" value="8" /></div>
    <div class="row"><label>投资年限 <b id="lblYears">10 年</b></label><input id="years" type="range" min="1" max="30" step="1" value="10" /></div>
  </form>
  <div class="card">
    <div class="res">
      <div><span>预计终值</span><strong id="finalVal">¥0</strong></div>
      <div><span>累计投入本金</span><strong id="principalVal">¥0</strong></div>
    </div>
    <svg id="curve" viewBox="0 0 340 130" width="100%" height="130" style="margin-top:12px"></svg>
  </div>
<script>
  var amtEl = document.getElementById('amt');
  var rateEl = document.getElementById('rate');
  var yearsEl = document.getElementById('years');
  try {
    var saved = localStorage.getItem('hv_calc_amt');
    if (saved) amtEl.value = saved;
  } catch (e) {}
  function fmt(n){ return '¥' + Math.round(n).toLocaleString('zh-CN'); }
  function update(){
    var m = Number(amtEl.value), r = Number(rateEl.value)/100/12, y = Number(yearsEl.value);
    try { localStorage.setItem('hv_calc_amt', String(m)); } catch (e) {}
    document.getElementById('lblAmt').textContent = fmt(m);
    document.getElementById('lblRate').textContent = Number(rateEl.value).toFixed(1)+'%';
    document.getElementById('lblYears').textContent = y+' 年';
    var pts = [], maxV = 1;
    for (var i = 0; i <= y; i++){
      var n = i * 12;
      var fv = r > 0 ? m * ((Math.pow(1+r, n) - 1) / r) : m * n;
      pts.push(fv);
      if (fv > maxV) maxV = fv;
    }
    var total = pts[pts.length - 1];
    document.getElementById('finalVal').textContent = fmt(total);
    document.getElementById('principalVal').textContent = fmt(m * y * 12);
    var path = pts.map(function(v, idx){
      var x = 10 + (idx / Math.max(1, y)) * 320;
      var yy = 114 - (v / maxV) * 96;
      return (idx === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + yy.toFixed(1);
    }).join(' ');
    var area = path + ' L330 114 L10 114 Z';
    document.getElementById('curve').innerHTML =
      '<path d="'+area+'" fill="rgba(16,163,127,0.16)"></path>' +
      '<path d="'+path+'" fill="none" stroke="#10A37F" stroke-width="2.5" stroke-linecap="round"></path>';
  }
  [amtEl, rateEl, yearsEl].forEach(function(el){ el.addEventListener('input', update); });
  update();
</script>
</body>
</html>`;

const SAMPLE_CLAUDE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="theme-color" content="#D97757" />
<title>移动端排版与公式速查卡 · Claude</title>
<style>
  :root{--bg:#faf7f2;--surface:#fffdf9;--ink:#1f1d1a;--muted:#6f6960;--line:#e8e1d5;--accent:#D97757}
  body.dark{--bg:#181614;--surface:#221f1c;--ink:#f3efe8;--muted:#a39b8f;--line:#332f2a}
  *{box-sizing:border-box}
  body{margin:0;padding:20px;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--ink);line-height:1.65;transition:background .2s,color .2s}
  header{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}
  h1{margin:0;font-size:19px}
  button{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:5px 12px;font-size:12px;cursor:pointer}
  .card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:12px}
  code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
  pre{background:rgba(217,119,87,.09);padding:10px;border-radius:10px;overflow-x:auto;margin:8px 0 0}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th,td{padding:7px 6px;border-bottom:1px solid var(--line);text-align:left}
  .formula{padding:10px 12px;border-left:3px solid var(--accent);background:rgba(217,119,87,.07);border-radius:0 10px 10px 0;font-size:13px}
</style>
</head>
<body>
  <header>
    <h1>移动端阅读排版速查卡</h1>
    <button id="toggle">切换深浅</button>
  </header>
  <article class="card">
    <p style="margin-top:0;font-size:13px">在 360px–430px 手机竖屏下，建议正文 15–16px、行高 1.65、段落间距 0.9em，以保证单手浏览清晰舒适。</p>
    <div class="formula">对比度公式（KaTeX / Math 参考）：<code>C = (L₁ + 0.05) / (L₂ + 0.05) ≥ 4.5</code></div>
    <pre>body { font-size: 15px; line-height: 1.65; }</pre>
  </article>
  <div class="card">
    <table>
      <thead><tr><th>层级</th><th>字号</th><th>字重</th><th>行高</th></tr></thead>
      <tbody>
        <tr><td>页面标题</td><td>20px</td><td>600</td><td>1.3</td></tr>
        <tr><td>卡片标题</td><td>15px</td><td>600</td><td>1.4</td></tr>
        <tr><td>正文阅读</td><td>14–15px</td><td>400</td><td>1.65</td></tr>
        <tr><td>元数据</td><td>11–12px</td><td>500</td><td>1.4</td></tr>
      </tbody>
    </table>
  </div>
<script>
  document.getElementById('toggle').addEventListener('click', function(){
    document.body.classList.toggle('dark');
  });
</script>
</body>
</html>`;

async function createSeedData(): Promise<{
  categories: Category[];
  docs: HtmlDocument[];
  contents: HtmlContentRecord[];
  bindings: AiConversationBinding[];
}> {
  const now = Date.now();
  const categories: Category[] = [
    { id: INBOX_CATEGORY_ID, name: '未分类', icon: 'inbox', color: '#64748B', sortOrder: 0, isSystem: true, createdAt: now },
    { id: 'cat-ai-tools', name: '交互工具', icon: 'sparkles', color: '#4D6BFE', sortOrder: 1, createdAt: now },
    { id: 'cat-data-viz', name: '图表报告', icon: 'bar-chart-3', color: '#10A37F', sortOrder: 2, createdAt: now },
    { id: 'cat-reading', name: '阅读笔记', icon: 'book-open', color: '#D97757', sortOrder: 3, createdAt: now },
  ];

  const seedSpecs = [
    {
      id: 'seed-deepseek-kpi',
      fileName: 'deepseek-q4-dashboard.html',
      categoryId: 'cat-data-viz',
      sourceAppId: 'deepseek',
      sourceAppName: 'DeepSeek',
      conversationKey: 'seed-ds-analytics',
      conversationTitle: '经营数据分析对话',
      html: SAMPLE_DEEPSEEK_HTML,
      starred: true,
      offsetMs: 120_000,
    },
    {
      id: 'seed-chatgpt-calc',
      fileName: 'compound-calculator.html',
      categoryId: 'cat-ai-tools',
      sourceAppId: 'chatgpt',
      sourceAppName: 'ChatGPT',
      conversationKey: 'seed-gp-finance',
      conversationTitle: '理财工具生成对话',
      html: SAMPLE_CHATGPT_HTML,
      starred: false,
      offsetMs: 360_000,
    },
    {
      id: 'seed-claude-typography',
      fileName: 'mobile-typography-guide.html',
      categoryId: 'cat-reading',
      sourceAppId: 'claude',
      sourceAppName: 'Claude',
      conversationKey: 'seed-cl-design',
      conversationTitle: '排版规范探讨',
      html: SAMPLE_CLAUDE_HTML,
      starred: false,
      offsetMs: 900_000,
    },
  ];

  const docs: HtmlDocument[] = [];
  const contents: HtmlContentRecord[] = [];
  for (const spec of seedSpecs) {
    const norm = normalizeHtmlForSandbox(spec.html, { securityMode: 'compatible', titleFallback: spec.fileName });
    const contentHash = await sha256Hex(spec.html);
    const sizeBytes = textEncoder.encode(spec.html).byteLength;
    const ts = now - spec.offsetMs;
    docs.push({
      id: spec.id,
      title: norm.title,
      fileName: spec.fileName,
      categoryId: spec.categoryId,
      sourceAppId: spec.sourceAppId,
      sourceAppName: spec.sourceAppName,
      conversationKey: spec.conversationKey,
      conversationTitle: spec.conversationTitle,
      sizeBytes,
      contentHash,
      encoding: 'utf-8',
      isMhtml: false,
      isFragment: norm.isFragment,
      version: 1,
      starred: spec.starred,
      excerpt: norm.excerpt,
      cover: norm.cover,
      createdAt: ts,
      updatedAt: ts,
      lastOpenedAt: ts,
    });
    contents.push({
      docId: spec.id,
      rawHtml: spec.html,
      searchText: norm.searchText,
    });
  }

  return { categories, docs, contents, bindings: [] };
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function ensureInboxCategory(categories: Category[]): Category[] {
  if (categories.some((c) => c.id === INBOX_CATEGORY_ID)) return categories;
  return [
    {
      id: INBOX_CATEGORY_ID,
      name: '未分类',
      icon: 'inbox',
      color: '#64748B',
      sortOrder: 0,
      isSystem: true,
      createdAt: Date.now(),
    },
    ...categories,
  ];
}

class MemoryVaultFallback {
  meta = new Map<string, unknown>();
  categories = new Map<string, Category>();
  bindings = new Map<string, AiConversationBinding>();
  documents = new Map<string, HtmlDocument>();
  contents = new Map<string, HtmlContentRecord>();
  searchIndex = new Map<string, string>();
}

class VaultDatabase {
  private db: IDBDatabase | null = null;
  private mem: MemoryVaultFallback | null = null;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.db || this.mem) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        if (typeof indexedDB === 'undefined') {
          this.mem = new MemoryVaultFallback();
          await this.seedIfNeeded();
          return;
        }
        this.db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = (event) => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_META)) {
              db.createObjectStore(STORE_META, { keyPath: 'key' });
            }
            if (!db.objectStoreNames.contains(STORE_CATEGORIES)) {
              db.createObjectStore(STORE_CATEGORIES, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_BINDINGS)) {
              db.createObjectStore(STORE_BINDINGS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
              db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_CONTENTS)) {
              db.createObjectStore(STORE_CONTENTS, { keyPath: 'docId' });
            }
            if (!db.objectStoreNames.contains(STORE_SEARCH)) {
              db.createObjectStore(STORE_SEARCH, { keyPath: 'docId' });
            }

            // v1 -> v2 migration: populate lightweight search_index from existing contents without losing data.
            const upgradeTx = req.transaction;
            if (
              event.oldVersion > 0 &&
              event.oldVersion < 2 &&
              upgradeTx &&
              db.objectStoreNames.contains(STORE_CONTENTS)
            ) {
              const contentStore = upgradeTx.objectStore(STORE_CONTENTS);
              const searchStore = upgradeTx.objectStore(STORE_SEARCH);
              const cursorReq = contentStore.openCursor();
              cursorReq.onsuccess = () => {
                const cursor = cursorReq.result;
                if (!cursor) return;
                const val = cursor.value as HtmlContentRecord;
                if (val && typeof val.docId === 'string') {
                  searchStore.put({
                    docId: val.docId,
                    searchText: typeof val.searchText === 'string' ? val.searchText : '',
                  } satisfies SearchIndexEntry);
                }
                cursor.continue();
              };
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
        });
      } catch {
        this.db = null;
        this.mem = new MemoryVaultFallback();
      }
      await this.seedIfNeeded();
    })();

    return this.initPromise;
  }

  private async getMeta<T>(key: string): Promise<T | undefined> {
    if (this.mem) return this.mem.meta.get(key) as T | undefined;
    const tx = this.db!.transaction(STORE_META, 'readonly');
    const entry = await idbRequest<MetaEntry<T> | undefined>(tx.objectStore(STORE_META).get(key));
    return entry?.value;
  }

  private async putMeta<T>(key: string, value: T): Promise<void> {
    if (this.mem) {
      this.mem.meta.set(key, value);
      return;
    }
    const tx = this.db!.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value } satisfies MetaEntry<T>);
    await idbTxDone(tx);
  }

  private async seedIfNeeded(): Promise<void> {
    const seeded = await this.getMeta<boolean>('seeded');
    if (seeded) return;

    const existingDocs = this.mem
      ? this.mem.documents.size
      : await idbRequest(this.db!.transaction(STORE_DOCUMENTS, 'readonly').objectStore(STORE_DOCUMENTS).count());
    const existingCats = this.mem
      ? this.mem.categories.size
      : await idbRequest(this.db!.transaction(STORE_CATEGORIES, 'readonly').objectStore(STORE_CATEGORIES).count());

    if (existingDocs === 0 && existingCats === 0) {
      const seed = await createSeedData();
      if (this.mem) {
        seed.categories.forEach((c) => this.mem!.categories.set(c.id, c));
        seed.docs.forEach((d) => this.mem!.documents.set(d.id, d));
        seed.contents.forEach((c) => {
          this.mem!.contents.set(c.docId, c);
          this.mem!.searchIndex.set(c.docId, c.searchText);
        });
        this.mem.meta.set('settings', DEFAULT_SETTINGS);
        this.mem.meta.set('seeded', true);
        return;
      }
      const tx = this.db!.transaction(
        [STORE_CATEGORIES, STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH, STORE_BINDINGS, STORE_META],
        'readwrite'
      );
      const catStore = tx.objectStore(STORE_CATEGORIES);
      const docStore = tx.objectStore(STORE_DOCUMENTS);
      const contentStore = tx.objectStore(STORE_CONTENTS);
      const searchStore = tx.objectStore(STORE_SEARCH);
      const metaStore = tx.objectStore(STORE_META);
      seed.categories.forEach((c) => catStore.put(c));
      seed.docs.forEach((d) => docStore.put(d));
      seed.contents.forEach((c) => {
        contentStore.put(c);
        searchStore.put({ docId: c.docId, searchText: c.searchText } satisfies SearchIndexEntry);
      });
      metaStore.put({ key: 'settings', value: DEFAULT_SETTINGS });
      metaStore.put({ key: 'seeded', value: true });
      await idbTxDone(tx);
      return;
    }

    await this.putMeta('seeded', true);
  }

  async loadAll(): Promise<LoadedVaultSnapshot> {
    await this.init();
    let docs: HtmlDocument[];
    let categories: Category[];
    let bindings: AiConversationBinding[];
    let rawSettings: Partial<AppSettings> | undefined;
    const contentMap = new Map<string, string>();

    if (this.mem) {
      docs = Array.from(this.mem.documents.values());
      categories = Array.from(this.mem.categories.values());
      bindings = Array.from(this.mem.bindings.values());
      rawSettings = this.mem.meta.get('settings') as Partial<AppSettings> | undefined;
      this.mem.searchIndex.forEach((text, docId) => contentMap.set(docId, text));
    } else {
      // Cold start reads only lightweight search_index, never STORE_CONTENTS.getAll().
      const tx = this.db!.transaction(
        [STORE_DOCUMENTS, STORE_CATEGORIES, STORE_BINDINGS, STORE_SEARCH, STORE_META],
        'readonly'
      );
      const [d, c, b, searchEntries, s] = await Promise.all([
        idbRequest<HtmlDocument[]>(tx.objectStore(STORE_DOCUMENTS).getAll()),
        idbRequest<Category[]>(tx.objectStore(STORE_CATEGORIES).getAll()),
        idbRequest<AiConversationBinding[]>(tx.objectStore(STORE_BINDINGS).getAll()),
        idbRequest<SearchIndexEntry[]>(tx.objectStore(STORE_SEARCH).getAll()),
        idbRequest<MetaEntry<Partial<AppSettings>> | undefined>(tx.objectStore(STORE_META).get('settings')),
      ]);
      docs = d;
      categories = c;
      bindings = b;
      rawSettings = s?.value;
      for (let i = 0; i < searchEntries.length; i++) {
        contentMap.set(searchEntries[i].docId, searchEntries[i].searchText);
      }
    }

    const ensuredCategories = ensureInboxCategory(categories).sort((a, b) => a.sortOrder - b.sortOrder);
    docs.sort((a, b) => b.updatedAt - a.updatedAt);
    bindings.sort((a, b) => b.updatedAt - a.updatedAt);

    return {
      docs,
      categories: ensuredCategories,
      bindings,
      settings: { ...DEFAULT_SETTINGS, ...(rawSettings ?? {}) },
      contentMap,
    };
  }

  async saveDocument(doc: HtmlDocument, content: HtmlContentRecord): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.documents.set(doc.id, doc);
      this.mem.contents.set(content.docId, content);
      this.mem.searchIndex.set(content.docId, content.searchText);
      return;
    }
    const tx = this.db!.transaction([STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH], 'readwrite');
    tx.objectStore(STORE_DOCUMENTS).put(doc);
    tx.objectStore(STORE_CONTENTS).put(content);
    tx.objectStore(STORE_SEARCH).put({
      docId: content.docId,
      searchText: content.searchText,
    } satisfies SearchIndexEntry);
    await idbTxDone(tx);
  }

  async updateDocumentMeta(doc: HtmlDocument): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.documents.set(doc.id, doc);
      return;
    }
    const tx = this.db!.transaction(STORE_DOCUMENTS, 'readwrite');
    tx.objectStore(STORE_DOCUMENTS).put(doc);
    await idbTxDone(tx);
  }

  async getDocumentRawHtml(docId: string): Promise<string | null> {
    await this.init();
    if (this.mem) {
      return this.mem.contents.get(docId)?.rawHtml ?? null;
    }
    const tx = this.db!.transaction(STORE_CONTENTS, 'readonly');
    const record = await idbRequest<HtmlContentRecord | undefined>(tx.objectStore(STORE_CONTENTS).get(docId));
    return record?.rawHtml ?? null;
  }

  async deleteDocument(docId: string): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.documents.delete(docId);
      this.mem.contents.delete(docId);
      this.mem.searchIndex.delete(docId);
      return;
    }
    const tx = this.db!.transaction([STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH], 'readwrite');
    tx.objectStore(STORE_DOCUMENTS).delete(docId);
    tx.objectStore(STORE_CONTENTS).delete(docId);
    tx.objectStore(STORE_SEARCH).delete(docId);
    await idbTxDone(tx);
  }

  async batchUpdateDocumentCategory(
    docIds: string[],
    categoryId: string,
    updatedAt: number
  ): Promise<void> {
    if (docIds.length === 0) return;
    await this.init();
    const uniqueIds = Array.from(new Set(docIds));
    if (this.mem) {
      for (const docId of uniqueIds) {
        const doc = this.mem.documents.get(docId);
        if (doc) this.mem.documents.set(docId, { ...doc, categoryId, updatedAt });
      }
      return;
    }
    const tx = this.db!.transaction(STORE_DOCUMENTS, 'readwrite');
    const store = tx.objectStore(STORE_DOCUMENTS);
    for (const docId of uniqueIds) {
      const req = store.get(docId);
      req.onsuccess = () => {
        const doc = req.result as HtmlDocument | undefined;
        if (doc) store.put({ ...doc, categoryId, updatedAt });
      };
    }
    await idbTxDone(tx);
  }

  async batchDeleteDocuments(docIds: string[]): Promise<void> {
    if (docIds.length === 0) return;
    await this.init();
    const uniqueIds = Array.from(new Set(docIds));
    if (this.mem) {
      for (const docId of uniqueIds) {
        this.mem.documents.delete(docId);
        this.mem.contents.delete(docId);
        this.mem.searchIndex.delete(docId);
      }
      return;
    }
    const tx = this.db!.transaction([STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH], 'readwrite');
    const docStore = tx.objectStore(STORE_DOCUMENTS);
    const contentStore = tx.objectStore(STORE_CONTENTS);
    const searchStore = tx.objectStore(STORE_SEARCH);
    for (const docId of uniqueIds) {
      docStore.delete(docId);
      contentStore.delete(docId);
      searchStore.delete(docId);
    }
    await idbTxDone(tx);
  }

  async saveCategory(cat: Category): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.categories.set(cat.id, cat);
      return;
    }
    const tx = this.db!.transaction(STORE_CATEGORIES, 'readwrite');
    tx.objectStore(STORE_CATEGORIES).put(cat);
    await idbTxDone(tx);
  }

  async deleteCategory(catId: string): Promise<void> {
    await this.init();
    if (catId === INBOX_CATEGORY_ID) return;
    if (this.mem) {
      this.mem.categories.delete(catId);
      return;
    }
    const tx = this.db!.transaction(STORE_CATEGORIES, 'readwrite');
    tx.objectStore(STORE_CATEGORIES).delete(catId);
    await idbTxDone(tx);
  }

  async saveBinding(b: AiConversationBinding): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.bindings.set(b.id, b);
      return;
    }
    const tx = this.db!.transaction(STORE_BINDINGS, 'readwrite');
    tx.objectStore(STORE_BINDINGS).put(b);
    await idbTxDone(tx);
  }

  async saveBindingsBatch(list: AiConversationBinding[]): Promise<void> {
    await this.init();
    if (list.length === 0) return;
    if (this.mem) {
      list.forEach((b) => this.mem!.bindings.set(b.id, b));
      return;
    }
    const tx = this.db!.transaction(STORE_BINDINGS, 'readwrite');
    const store = tx.objectStore(STORE_BINDINGS);
    list.forEach((b) => store.put(b));
    await idbTxDone(tx);
  }

  async deleteBinding(id: string): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.bindings.delete(id);
      return;
    }
    const tx = this.db!.transaction(STORE_BINDINGS, 'readwrite');
    tx.objectStore(STORE_BINDINGS).delete(id);
    await idbTxDone(tx);
  }

  async saveSettings(s: AppSettings): Promise<void> {
    await this.init();
    await this.putMeta('settings', s);
  }

  async exportBackupJson(
    options?: { resolveRawHtml?: (doc: HtmlDocument) => Promise<string | null> }
  ): Promise<string> {
    await this.init();
    const snapshot = await this.loadAll();
    let rawContents: HtmlContentRecord[];
    if (this.mem) {
      rawContents = Array.from(this.mem.contents.values());
    } else {
      const tx = this.db!.transaction(STORE_CONTENTS, 'readonly');
      rawContents = await idbRequest<HtmlContentRecord[]>(tx.objectStore(STORE_CONTENTS).getAll());
    }

    const resolveRawHtml = options?.resolveRawHtml;
    const byId = new Map<string, HtmlContentRecord>(rawContents.map((c) => [c.docId, c]));
    if (resolveRawHtml) {
      for (const doc of snapshot.docs) {
        const existing = byId.get(doc.id);
        if (existing?.rawHtml) continue;
        const resolved = await resolveRawHtml(doc);
        if (resolved !== null) {
          byId.set(doc.id, {
            docId: doc.id,
            rawHtml: resolved,
            searchText: existing?.searchText ?? '',
          });
        }
      }
    }

    const payload: BackupPayload = {
      format: 'html-vault-backup',
      schemaVersion: 1,
      exportedAt: Date.now(),
      settings: snapshot.settings,
      categories: snapshot.categories,
      bindings: snapshot.bindings,
      documents: snapshot.docs,
      contents: Array.from(byId.values()),
    };
    return JSON.stringify(payload);
  }

  async importBackupJson(
    jsonText: string,
    mode: 'merge' | 'replace'
  ): Promise<{ docs: number; categories: number; bindings: number }> {
    await this.init();
    const parsed = JSON.parse(jsonText) as BackupPayload;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('备份文件不是有效的 JSON 对象');
    }
    if (parsed.format && parsed.format !== 'html-vault-backup') {
      throw new Error('无法识别的备份格式标识');
    }

    const categories = Array.isArray(parsed.categories) ? parsed.categories : [];
    const bindings = Array.isArray(parsed.bindings) ? parsed.bindings : [];
    const documents = Array.isArray(parsed.documents) ? parsed.documents : [];
    const contentsRaw = Array.isArray(parsed.contents) ? parsed.contents : [];

    const validCategories = categories.filter(
      (c): c is Category => Boolean(c && typeof c.id === 'string' && typeof c.name === 'string')
    );
    const validBindings = bindings.filter(
      (b): b is AiConversationBinding =>
        Boolean(b && typeof b.id === 'string' && typeof b.appId === 'string' && typeof b.categoryId === 'string')
    );
    const validDocs = documents.filter(
      (d): d is HtmlDocument =>
        Boolean(d && typeof d.id === 'string' && typeof d.title === 'string' && typeof d.categoryId === 'string')
    );

    const contentById = new Map<string, HtmlContentRecord>();
    for (const item of contentsRaw) {
      if (!item || typeof item.docId !== 'string') continue;
      let searchText = typeof item.searchText === 'string' ? item.searchText : '';
      if (!searchText && typeof item.rawHtml === 'string') {
        searchText = normalizeHtmlForSandbox(item.rawHtml, { securityMode: 'compatible' }).searchText;
      }
      contentById.set(item.docId, {
        docId: item.docId,
        rawHtml: typeof item.rawHtml === 'string' ? item.rawHtml : undefined,
        searchText,
      });
    }

    const catsToWrite = mode === 'replace' ? ensureInboxCategory(validCategories) : validCategories;
    const prevSettings = parsed.settings
      ? await this.getMeta<Partial<AppSettings>>('settings')
      : undefined;
    const nextSettings = parsed.settings
      ? { ...DEFAULT_SETTINGS, ...(prevSettings ?? {}), ...parsed.settings }
      : undefined;

    if (this.mem) {
      if (mode === 'replace') {
        this.mem.categories.clear();
        this.mem.bindings.clear();
        this.mem.documents.clear();
        this.mem.contents.clear();
        this.mem.searchIndex.clear();
      }
      catsToWrite.forEach((c) => this.mem!.categories.set(c.id, c));
      validBindings.forEach((b) => this.mem!.bindings.set(b.id, b));
      validDocs.forEach((d) => this.mem!.documents.set(d.id, d));
      contentById.forEach((ct) => {
        this.mem!.contents.set(ct.docId, ct);
        this.mem!.searchIndex.set(ct.docId, ct.searchText);
      });
      if (nextSettings) {
        this.mem.meta.set('settings', nextSettings);
      }
      this.mem.meta.set('seeded', true);
    } else {
      const tx = this.db!.transaction(
        [STORE_CATEGORIES, STORE_BINDINGS, STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH, STORE_META],
        'readwrite'
      );
      const catStore = tx.objectStore(STORE_CATEGORIES);
      const bindStore = tx.objectStore(STORE_BINDINGS);
      const docStore = tx.objectStore(STORE_DOCUMENTS);
      const contentStore = tx.objectStore(STORE_CONTENTS);
      const searchStore = tx.objectStore(STORE_SEARCH);
      const metaStore = tx.objectStore(STORE_META);

      if (mode === 'replace') {
        catStore.clear();
        bindStore.clear();
        docStore.clear();
        contentStore.clear();
        searchStore.clear();
      }
      catsToWrite.forEach((c) => catStore.put(c));
      validBindings.forEach((b) => bindStore.put(b));
      validDocs.forEach((d) => docStore.put(d));
      contentById.forEach((ct) => {
        contentStore.put(ct);
        searchStore.put({ docId: ct.docId, searchText: ct.searchText } satisfies SearchIndexEntry);
      });
      if (nextSettings) {
        metaStore.put({ key: 'settings', value: nextSettings });
      }
      metaStore.put({ key: 'seeded', value: true });
      await idbTxDone(tx);
    }

    return {
      docs: validDocs.length,
      categories: validCategories.length,
      bindings: validBindings.length,
    };
  }
}

export const vaultDb = new VaultDatabase();
