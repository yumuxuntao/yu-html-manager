import type { SimulatorScenario } from '../types';

// Authentic GBK byte array for a minimal Chinese HTML fragment test (validates GB18030 decoding).
const GBK_FRAGMENT_BYTES = new Uint8Array([
  0x3c, 0x64, 0x69, 0x76, 0x20, 0x73, 0x74, 0x79, 0x6c, 0x65, 0x3d, 0x22, 0x66, 0x6f, 0x6e, 0x74,
  0x2d, 0x66, 0x61, 0x6d, 0x69, 0x6c, 0x79, 0x3a, 0x73, 0x61, 0x6e, 0x73, 0x2d, 0x73, 0x65, 0x72,
  0x69, 0x66, 0x3b, 0x70, 0x61, 0x64, 0x64, 0x69, 0x6e, 0x67, 0x3a, 0x32, 0x30, 0x70, 0x78, 0x3b,
  0x62, 0x61, 0x63, 0x6b, 0x67, 0x72, 0x6f, 0x75, 0x6e, 0x64, 0x3a, 0x23, 0x66, 0x65, 0x66, 0x39,
  0x63, 0x33, 0x3b, 0x62, 0x6f, 0x72, 0x64, 0x65, 0x72, 0x2d, 0x72, 0x61, 0x64, 0x69, 0x75, 0x73,
  0x3a, 0x31, 0x34, 0x70, 0x78, 0x3b, 0x63, 0x6f, 0x6c, 0x6f, 0x72, 0x3a, 0x23, 0x37, 0x31, 0x33,
  0x66, 0x31, 0x32, 0x22, 0x3e, 0x3c, 0x68, 0x32, 0x3e, 0x47, 0x42, 0x4b, 0x20,
  // "中文碎片兼容测试" in GBK
  0xd6, 0xd0, 0xce, 0xc4, 0xcb, 0xe9, 0xc6, 0xac, 0xbc, 0xe6, 0xc8, 0xdd, 0xb2, 0xe2, 0xca, 0xd4,
  0x3c, 0x2f, 0x68, 0x32, 0x3e, 0x3c, 0x70, 0x3e,
  // "无<html>标签且为GB18030编码，已自动转码补全视口。"
  0xce, 0xde, 0x20, 0x68, 0x74, 0x6d, 0x6c, 0x20, 0xb1, 0xea, 0xc7, 0xa9, 0xc7, 0xd2, 0xce, 0xaa,
  0x47, 0x42, 0x31, 0x38, 0x30, 0x33, 0x30, 0xb1, 0xe0, 0xc2, 0xeb, 0xa3, 0xac, 0xd2, 0xd1, 0xd7,
  0xd4, 0xb6, 0xaf, 0xd7, 0xaa, 0xc2, 0xeb, 0xb2, 0xb9, 0xc8, 0xab, 0xca, 0xd3, 0xbf, 0xda, 0xa1,
  0xa3, 0x3c, 0x2f, 0x70, 0x3e, 0x3c, 0x2f, 0x64, 0x69, 0x76, 0x3e,
]);

const DEEPSEEK_CHART_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>季度营收看板 - DeepSeek</title>
<style>
  *{box-sizing:border-box}body{margin:0;padding:20px;font-family:system-ui,-apple-system,sans-serif;background:#f4f7ff;color:#111827}
  .card{background:#fff;border-radius:16px;padding:18px;box-shadow:0 6px 24px rgba(77,107,254,.08);max-width:520px;margin:0 auto}
  .tabs{display:flex;gap:8px;margin:12px 0 16px}.btn{border:1px solid #dbe2ff;background:#f5f7ff;color:#334155;padding:6px 12px;border-radius:999px;font-size:12px;cursor:pointer}
  .btn.active{background:#4d6bfe;color:#fff;border-color:#4d6bfe}.bars{display:flex;align-items:flex-end;gap:14px;height:150px;padding:12px 4px;border-bottom:1px solid #e5e7eb}
  .col{flex:1;display:flex;flex-direction:column;align-items:center;gap:6px}.bar{width:100%;border-radius:8px 8px 0 0;background:linear-gradient(180deg,#4d6bfe,#8ba0ff);transition:height .25s ease}
  .val{font-size:12px;font-weight:700;color:#4d6bfe}.lbl{font-size:11px;color:#64748b}
</style>
</head>
<body>
  <div class="card">
    <div style="font-size:11px;color:#4d6bfe;font-weight:700">DeepSeek 分析报告</div>
    <h2 style="margin:6px 0 4px;font-size:19px">2026 季度业务增长看板</h2>
    <div class="tabs">
      <button class="btn active" onclick="render('rev',this)">营收 (万)</button>
      <button class="btn" onclick="render('usr',this)">活跃用户 (k)</button>
    </div>
    <div class="bars" id="bars"></div>
    <p id="note" style="font-size:12px;color:#64748b;margin:12px 0 0">点击按钮实时切换指标对比（纯离线 JS/SVG 交互）</p>
  </div>
<script>
  var ds={rev:[120,168,215,290],usr:[34,48,66,92]};
  var labels=['Q1','Q2','Q3','Q4'];
  function render(k,el){
    if(el){document.querySelectorAll('.btn').forEach(b=>b.classList.remove('active'));el.classList.add('active')}
    var arr=ds[k],max=Math.max.apply(null,arr);
    document.getElementById('bars').innerHTML=arr.map(function(v,i){
      var h=Math.round((v/max)*112);
      return '<div class="col"><span class="val">'+v+'</span><div class="bar" style="height:'+h+'px"></div><span class="lbl">'+labels[i]+'</span></div>';
    }).join('');
  }
  render('rev');
</script>
</body>
</html>`;

const CHATGPT_CALC_V1_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>定投复利计算器 | ChatGPT</title>
<style>
  body{margin:0;padding:20px;font-family:system-ui,sans-serif;background:#ecfdf5;color:#064e3b}
  .panel{max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:18px;border:1px solid #a7f3d0}
  label{display:block;font-size:12px;color:#047857;margin:10px 0 4px}
  input[type=range]{width:100%;accent-color:#10a37f}
  .res{margin-top:16px;padding:14px;border-radius:12px;background:#f0fdf4;text-align:center}
  .big{font-size:28px;font-weight:800;color:#10a37f}
</style>
</head>
<body>
  <div class="panel">
    <span style="font-size:11px;font-weight:700;color:#10a37f">ChatGPT · v1</span>
    <h2 style="margin:6px 0">月定投复利计算器</h2>
    <label>每月投入：<b id="mOut">2000</b> 元</label>
    <input id="m" type="range" min="500" max="20000" step="500" value="2000" oninput="calc()" />
    <label>年化收益：<b id="rOut">7</b>%</label>
    <input id="r" type="range" min="1" max="15" step="0.5" value="7" oninput="calc()" />
    <label>持续年限：<b id="yOut">10</b> 年</label>
    <input id="y" type="range" min="1" max="30" step="1" value="10" oninput="calc()" />
    <div class="res"><div style="font-size:12px">预估期末总资产</div><div class="big" id="total">-</div></div>
  </div>
<script>
  function calc(){
    var m=+mEl.value,r=+rEl.value/100/12,n=+yEl.value*12;
    mOut.textContent=m;rOut.textContent=rEl.value;yOut.textContent=yEl.value;
    var fv=m*(Math.pow(1+r,n)-1)/r;
    total.textContent='¥ '+Math.round(fv).toLocaleString();
  }
  var mEl=document.getElementById('m'),rEl=document.getElementById('r'),yEl=document.getElementById('y');
  calc();
</script>
</body>
</html>`;

const CHATGPT_CALC_V2_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>定投复利计算器 (含通胀折算) | ChatGPT</title>
<style>
  body{margin:0;padding:20px;font-family:system-ui,sans-serif;background:#ecfdf5;color:#064e3b}
  .panel{max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:18px;border:2px solid #10a37f}
  label{display:block;font-size:12px;color:#047857;margin:10px 0 4px}
  input[type=range]{width:100%;accent-color:#10a37f}
  .res{margin-top:16px;padding:14px;border-radius:12px;background:#f0fdf4;text-align:center}
  .big{font-size:26px;font-weight:800;color:#10a37f}
</style>
</head>
<body>
  <div class="panel">
    <span style="font-size:11px;font-weight:700;background:#10a37f;color:#fff;padding:2px 8px;border-radius:999px">ChatGPT · v2 升级版</span>
    <h2 style="margin:8px 0 4px">月定投复利计算器（含通胀率）</h2>
    <label>每月投入：<b id="mOut">3000</b> 元</label>
    <input id="m" type="range" min="500" max="20000" step="500" value="3000" oninput="calc()" />
    <label>名义年化：<b id="rOut">7</b>%</label>
    <input id="r" type="range" min="1" max="15" step="0.5" value="7" oninput="calc()" />
    <label>通胀率：<b id="iOut">2.5</b>%</label>
    <input id="inf" type="range" min="0" max="6" step="0.5" value="2.5" oninput="calc()" />
    <label>持续年限：<b id="yOut">10</b> 年</label>
    <input id="y" type="range" min="1" max="30" step="1" value="10" oninput="calc()" />
    <div class="res"><div style="font-size:12px">实际购买力估算</div><div class="big" id="total">-</div></div>
  </div>
<script>
  function calc(){
    var m=+mEl.value,r=(+rEl.value-+iEl.value)/100/12,n=+yEl.value*12;
    mOut.textContent=m;rOut.textContent=rEl.value;iOut.textContent=iEl.value;yOut.textContent=yEl.value;
    var fv=Math.abs(r)<1e-6?m*n:m*(Math.pow(1+r,n)-1)/r;
    total.textContent='¥ '+Math.round(fv).toLocaleString();
  }
  var mEl=document.getElementById('m'),rEl=document.getElementById('r'),iEl=document.getElementById('inf'),yEl=document.getElementById('y');
  calc();
</script>
</body>
</html>`;

const CLAUDE_CARDS_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="ai-vault-conversation" content="art-rust-ownership-99" />
<title>Rust 所有权速查闪卡 - Claude</title>
<style>
  body{margin:0;padding:24px;font-family:system-ui,sans-serif;background:#faf5f2;color:#3d2419;display:flex;align-items:center;justify-content:center;min-height:85vh}
  .wrap{width:100%;max-width:440px;text-align:center}
  .card{background:#fff;border:1px solid #f2d5c9;border-radius:18px;padding:28px 20px;min-height:170px;display:flex;flex-direction:column;justify-content:center;cursor:pointer;box-shadow:0 8px 20px rgba(217,119,87,.12)}
  .tag{font-size:11px;font-weight:700;color:#d97757;margin-bottom:10px}
  button{margin-top:16px;border:0;background:#d97757;color:#fff;padding:10px 20px;border-radius:12px;font-size:13px;font-weight:600;cursor:pointer}
</style>
</head>
<body>
  <div class="wrap">
    <div class="card" onclick="flip()">
      <div class="tag" id="tag">点击翻转卡片 (1/3)</div>
      <div id="text" style="font-size:18px;font-weight:700;line-height:1.5">Rust 中每个值同一时刻有几个所有者？</div>
    </div>
    <button onclick="nextCard()">下一张闪卡</button>
  </div>
<script>
  var cards=[
    ['Rust 中每个值同一时刻有几个所有者？','有且仅有一个所有者（Single Ownership）。'],
    ['不可变借用与可变借用能否共存？','不能。同一作用域内要么多个 &T，要么唯一一个 &mut T。'],
    ['所有者离开作用域时发生什么？','自动调用 Drop 释放内存，零 GC 开销。']
  ];
  var i=0,showBack=false;
  function draw(){tag.textContent=(showBack?'答案 ':'问题 ')+'('+(i+1)+'/'+cards.length+')';text.textContent=cards[i][showBack?1:0]}
  function flip(){showBack=!showBack;draw()}
  function nextCard(){i=(i+1)%cards.length;showBack=false;draw()}
</script>
</body>
</html>`;

const GEMINI_SUMMARY_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>前端框架性能对比总结 - Gemini</title>
<style>
  body{margin:0;padding:20px;font-family:system-ui,sans-serif;background:#f0f6ff;color:#1e293b}
  .box{max-width:540px;margin:0 auto;background:#fff;border-radius:16px;padding:18px;border:1px solid #bfdbfe}
  table{width:100%;border-collapse:collapse;font-size:13px;margin:12px 0}
  th,td{padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:left}
  th{color:#1d4ed8;background:#eff6ff}
  details{background:#f8fafc;border-radius:10px;padding:10px 12px;margin-top:8px;font-size:13px}
  summary{cursor:pointer;font-weight:600;color:#2563eb}
</style>
</head>
<body>
  <div class="box">
    <div style="font-size:11px;font-weight:700;color:#4285f4">Gemini 对比纪要</div>
    <h2 style="margin:6px 0">轻量级移动端渲染选型</h2>
    <table>
      <tr><th>方案</th><th>首屏体积</th><th>交互复杂度</th></tr>
      <tr><td>React 19 + Vite</td><td>中</td><td>极佳</td></tr>
      <tr><td>原生 HTML</td><td>极小</td><td>适合单页报告</td></tr>
      <tr><td>Canvas/SVG</td><td>小</td><td>图表首选</td></tr>
    </table>
    <details open><summary>核心结论</summary><p style="margin:6px 0 0">离线 HTML 管理器通过 sandbox iframe + 内存存储垫片，可同时兼顾零外部依赖与完整 JS 交互。</p></details>
    <details><summary>落地建议</summary><p style="margin:6px 0 0">优先限制滚动列表中的 backdrop-filter 数量，保障安卓端 60/120fps。</p></details>
  </div>
</body>
</html>`;

const DOUBAO_NOTES_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>番茄钟专注学习卡 - 豆包</title>
<style>
  body{margin:0;padding:24px;font-family:system-ui,sans-serif;background:#eff6ff;color:#1e3a8a;text-align:center}
  .card{max-width:400px;margin:0 auto;background:#fff;border-radius:20px;padding:24px;border:1px solid #bfdbfe}
  .time{font-size:48px;font-weight:800;font-variant-numeric:tabular-nums;margin:16px 0;color:#2563eb}
  button{border:0;border-radius:12px;padding:10px 18px;font-size:13px;font-weight:600;margin:0 4px;cursor:pointer}
  .pri{background:#2563eb;color:#fff}.sec{background:#dbeafe;color:#1e40af}
</style>
</head>
<body>
  <div class="card">
    <div style="font-size:11px;font-weight:700;color:#2563eb">豆包学习笔记</div>
    <h2 style="margin:6px 0 0">25 分钟专注番茄钟</h2>
    <div class="time" id="clk">25:00</div>
    <div><button class="pri" onclick="toggle()" id="go">开始</button><button class="sec" onclick="reset()">重置</button></div>
    <p style="font-size:12px;color:#64748b;margin-top:16px">模拟无对话 ID 的国产 AI 导出文件，绑定后下次自动归入目标分类。</p>
  </div>
<script>
  var left=1500,t=null;
  function fmt(s){return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')}
  function toggle(){
    if(t){clearInterval(t);t=null;go.textContent='继续';return}
    go.textContent='暂停';
    t=setInterval(function(){if(left>0){left--;clk.textContent=fmt(left)}else{toggle()}},1000);
  }
  function reset(){if(t){clearInterval(t);t=null}left=1500;clk.textContent=fmt(left);go.textContent='开始'}
</script>
</body>
</html>`;

const WECHAT_RELAY_DEEPSEEK_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="generator" content="chat.deepseek.com" />
<title>团队周报汇总（朋友转发）</title>
<style>
  body{margin:0;padding:20px;font-family:system-ui,sans-serif;background:#f0fdf4;color:#14532d}
  .box{max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:18px;border:1px solid #bbf7d0}
  .pill{display:inline-block;font-size:11px;background:#dcfce7;color:#166534;padding:3px 10px;border-radius:999px;font-weight:700}
</style>
</head>
<body>
  <div class="box">
    <span class="pill">经微信转发 · 原始来源含 DeepSeek</span>
    <h2 style="margin:10px 0 6px">本周研发进度摘要</h2>
    <ul style="line-height:1.8;font-size:14px;padding-left:20px">
      <li>完成 Android Open-With 全格式接收桥接</li>
      <li>完成 L1/L2/L3 对话自动归类与防误触保护</li>
      <li>验证：<b>即使本机已置顶 DeepSeek L3 绑定，微信转发件也不会被误吞！</b></li>
    </ul>
  </div>
</body>
</html>`;

export const SIMULATOR_SCENARIOS: readonly SimulatorScenario[] = [
  {
    id: 'deepseek-chart',
    title: 'DeepSeek · 季度营收图表页',
    description: '模拟国产 AI 无对话 URL 导出，适合绑定 L3 置顶会话测试零选类归档',
    appId: 'deepseek',
    badge: 'L3 场景',
    payload: {
      action: 'SIMULATOR',
      rawText: DEEPSEEK_CHART_HTML,
      mimeType: 'text/html',
      displayName: 'answer_20261219.html',
      referrerPackage: 'com.deepseek.chat',
      uriAuthority: 'com.deepseek.chat.fileprovider',
      referrerConfidence: 'high',
    },
  },
  {
    id: 'chatgpt-calc',
    title: 'ChatGPT · 定投复利计算器',
    description: '携带 chatgpt.com/c/ UUID 对话链接，首次勾选后精确命中 L1',
    appId: 'chatgpt',
    badge: 'L1 精确',
    payload: {
      action: 'SIMULATOR',
      rawText: CHATGPT_CALC_V1_HTML,
      mimeType: 'text/html',
      displayName: 'calculator.html',
      referrerPackage: 'com.openai.chatgpt',
      uriAuthority: 'com.openai.chatgpt.fileprovider',
      extraText: 'https://chatgpt.com/c/67a1f3c2-9b10-4e2a-8c1d-123456789abc?utm_source=app',
      referrerConfidence: 'high',
    },
  },
  {
    id: 'chatgpt-calc-v2',
    title: 'ChatGPT · 同对话 v2 升级版',
    description: '复用上一场景完全相同的对话 UUID，实测免选类自动归类 + 版本演进 v2',
    appId: 'chatgpt',
    badge: 'v2 更新',
    payload: {
      action: 'SIMULATOR',
      rawText: CHATGPT_CALC_V2_HTML,
      mimeType: 'text/html',
      displayName: 'calculator_v2.html',
      referrerPackage: 'com.openai.chatgpt',
      uriAuthority: 'com.openai.chatgpt.fileprovider',
      extraText: 'https://chatgpt.com/c/67a1f3c2-9b10-4e2a-8c1d-123456789abc',
      referrerConfidence: 'high',
    },
  },
  {
    id: 'claude-cards',
    title: 'Claude · Rust 所有权闪卡',
    description: '通过 <meta name="ai-vault-conversation"> 提取 L1 指纹并清洗标题后缀',
    appId: 'claude',
    badge: 'Meta L1',
    payload: {
      action: 'SIMULATOR',
      rawText: CLAUDE_CARDS_HTML,
      mimeType: 'text/html',
      displayName: 'rust_flashcards.html',
      referrerPackage: 'com.anthropic.claude',
      uriAuthority: 'com.anthropic.claude.fileprovider',
      referrerConfidence: 'high',
    },
  },
  {
    id: 'gemini-summary',
    title: 'Gemini · 选型对比总结页',
    description: '模拟 g.co/gemini/share 短链，测试 L1 链接识别与折叠交互表',
    appId: 'gemini',
    badge: '短链 L1',
    payload: {
      action: 'SIMULATOR',
      rawText: GEMINI_SUMMARY_HTML,
      mimeType: 'text/html',
      displayName: 'framework_summary.html',
      referrerPackage: 'com.google.android.apps.bard',
      uriAuthority: 'com.google.android.apps.bard.fileprovider',
      extraText: 'https://g.co/gemini/share/a11893e12cb1',
      referrerConfidence: 'high',
    },
  },
  {
    id: 'doubao-notes',
    title: '豆包 · 番茄钟学习笔记',
    description: '无对话 ID 且带 (1) 序号文件名，验证文件名归一化与 L3 置顶会话',
    appId: 'doubao',
    badge: '无ID L3',
    payload: {
      action: 'SIMULATOR',
      rawText: DOUBAO_NOTES_HTML,
      mimeType: 'text/html',
      displayName: 'doubao_export(1).html',
      referrerPackage: 'com.larus.nova',
      uriAuthority: 'com.larus.nova.fileprovider',
      referrerConfidence: 'high',
    },
  },
  {
    id: 'wechat-relay-deepseek',
    title: '微信转发 · DeepSeek 周报',
    description: '穿透识别来源为 DeepSeek，但严禁误触你本机的 DeepSeek L3 置顶会话',
    appId: 'deepseek',
    relayAppId: 'wechat',
    badge: '防误吞',
    payload: {
      action: 'SIMULATOR',
      rawText: WECHAT_RELAY_DEEPSEEK_HTML,
      mimeType: 'text/html',
      displayName: 'weekly_report.html.1',
      referrerPackage: 'com.tencent.mm',
      uriAuthority: 'com.tencent.mm.external.fileprovider',
      referrerConfidence: 'high',
    },
  },
  {
    id: 'gbk-fragment',
    title: 'GBK 编码 · 残缺 HTML 片段',
    description: '真实 GB18030/GBK 字节流且无 <html>/<head>，验证自动转码与视口补全',
    appId: 'files',
    badge: 'GBK兼容',
    payload: {
      action: 'SIMULATOR',
      rawBytes: GBK_FRAGMENT_BYTES,
      mimeType: 'application/octet-stream',
      displayName: 'legacy_snippet.htm',
      referrerPackage: 'com.android.documentsui',
      uriAuthority: 'com.android.providers.downloads.documents',
      referrerConfidence: 'medium',
    },
  },
];
