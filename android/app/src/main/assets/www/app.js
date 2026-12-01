/* ============================================================
   双色球选号器 · 应用逻辑
   策略:覆盖优先(5 注 × 6 个互不重叠红球 → 覆盖 30/33 → 必然命中 ≥1 红球)
   历史数据只用于「覆盖哪 30 个号」的排序,对中奖概率贡献 = 0。
   ============================================================ */
'use strict';

const RED_N = 33, BLUE_N = 16, PICK = 6, PRICE = 2.0;
const EXP_HITS = 36 / 33;          // 随机期望命中数 1.0909
const EXP_BLUE = 1 / BLUE_N;        // 0.0625

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const LS = {
  get(k, d) { try { const v = localStorage.getItem('ssq.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('ssq.' + k, JSON.stringify(v)); } catch (e) {} },
};

const state = {
  draws: [],          // 历史开奖 [{i,d,r[6],b}]
  cfg: {
    nTickets: 5, useModels: true, autoLog: true, showEV: true,
    remoteUrl: '', theme: 'auto',
  },
  log: [],           // 预测留痕
  track: [],         // 已结算
};

// ---------- 启动 ----------
init();

async function init() {
  loadCfg();
  applyTheme();
  await loadHistory();
  state.log = LS.get('log', []);
  state.track = LS.get('track', []);
  bindUI();
  renderAll();
  registerSW();
  // 启动后静默更新一次(不打扰用户)
  setTimeout(() => { updateData(false); }, 1200);
}

function loadCfg() {
  Object.assign(state.cfg, LS.get('cfg', {}));
  $('#nTickets').value = state.cfg.nTickets;
  $('#useModels').checked = state.cfg.useModels;
  $('#autoLog').checked = state.cfg.autoLog;
  $('#showEV').checked = state.cfg.showEV;
  $('#remoteUrl').value = state.cfg.remoteUrl;
}

function saveCfg() {
  LS.set('cfg', state.cfg);
}

async function loadHistory() {
  // 数据源优先级:
  //   ① 用户在「设置」里填的远程地址(显式配置,优先)
  //   ② data/latest.json —— **同源**。GitHub Actions 每天把最新数据写到这个文件,
  //      而 Pages 部署的就是这个目录,所以同源直接取,不需要 CORS、不需要配置
  //   ③ data/ssq_history.json —— 随包内置的快照(离线兜底)
  //   ④ localStorage 里缓存的上次更新结果
  const cached = LS.get('draws', null);
  let data = null;
  const remote = state.cfg.remoteUrl.trim();
  if (remote) {
    try {
      const r = await fetch(remote, { cache: 'no-cache' });
      if (r.ok) data = await r.json();
    } catch (e) { /* 离线或跨域失败 → 继续下一个源 */ }
  }
  if (!data) {
    for (const p of ['data/latest.json', 'data/ssq_history.json']) {
      try {
        const r = await fetch(p, { cache: 'no-cache' });
        if (r.ok) {
          const j = await r.json();
          if (j && j.draws && j.draws.length) { data = j; break; }
        }
      } catch (e) { /* ignore */ }
    }
  }
  if (!data && cached) data = { draws: cached, updated: cached.length ? cached[cached.length - 1].d : '' };
  if (!data) {
    $('#dataStamp').textContent = '数据加载失败';
    return;
  }
  state.draws = data.draws;
  renderStamp();
}

// ---------- 数据更新 ----------
const HISTORY_URL =
  'https://datachart.500.com/ssq/history/newinc/history.php?start=03001&end=99999';

/** 解析 500.com 的历史页 HTML(GBK,已由原生桥解码成 JS 字符串) */
function parseHistoryHtml(html) {
  const rows = html.match(/<tr[^>]*class="t_tr1"[^>]*>[\s\S]*?<\/tr>/g) || [];
  const out = [];
  for (const r of rows) {
    const tds = (r.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(t =>
      t.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, '').trim());
    if (tds.length !== 17) continue;
    const reds = tds.slice(2, 8).map(Number);
    const blue = Number(tds[8]);
    const issue = tds[1];
    if (!reds.every(x => x >= 1 && x <= 33) || !(blue >= 1 && blue <= 16)) continue;
    out.push({ i: '20' + issue.slice(0, 2) + issue.slice(2), d: tds[16], r: reds, b: blue });
  }
  return out;
}

function mergeDraws(incoming) {
  const by = new Map(state.draws.map(d => [d.i, d]));
  let added = 0;
  for (const d of incoming) {
    if (!by.has(d.i)) { by.set(d.i, d); added++; }
    else by.set(d.i, d);          // 同一期也用新的覆盖(修数据)
  }
  const all = Array.from(by.values()).sort((a, b) => a.i < b.i ? -1 : 1);
  state.draws = all;
  LS.set('draws', all);
  return { added, total: all.length };
}

async function updateData(manual) {
  const btn = $('#updateBtn');
  if (btn) btn.disabled = true;
  toast('正在获取最新开奖数据…');

  // ① 安卓原生桥(绕过 CORS)
  if (window.AndroidBridge && typeof window.AndroidBridge.fetchText === 'function') {
    const ok = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 45000);
      window.__nativeFetchDone = (id, text) => {
        clearTimeout(timer);
        if (id !== 'hist') { resolve(false); return; }
        const t = String(text);
        // 桥只在出错时返回 JSON(以 '{' 开头);成功时返回原始 HTML ——
        // 不能对 HTML 直接 JSON.parse,否则 1MB 的页面必然解析失败。
        if (t.charAt(0) === '{') {
          try {
            const err = JSON.parse(t);
            if (err && err.__error__) { resolve({ error: err.__error__ }); return; }
          } catch (e) { /* 不是错误 JSON,当 HTML 处理 */ }
        }
        if (!t || t.indexOf('<tr') < 0) { resolve({ error: '返回内容不是网页' }); return; }
        resolve({ html: t });
      };
      try {
        window.AndroidBridge.fetchText(HISTORY_URL, 'hist');
      } catch (e) { clearTimeout(timer); resolve({ error: String(e) }); }
    });
    if (ok && ok.html) {
      const draws = parseHistoryHtml(ok.html);
      if (!draws.length) {
        toast('数据解析失败');
      } else {
        const r = mergeDraws(draws);
        renderAll();
        toast(r.added ? `已更新:新增 ${r.added} 期(共 ${r.total} 期)` : '数据已是最新');
      }
      if (btn) btn.disabled = false;
      return;
    }
    if (ok && ok.error) {
      toast('抓取失败:' + ok.error);
      if (btn) btn.disabled = false;
      return;
    }
  }

  // ③ Capacitor 原生 HTTP(iOS / Android 通用,同样绕过 CORS)
  if (window.CapacitorHttp && typeof window.CapacitorHttp.get === 'function') {
    try {
      const r = await window.CapacitorHttp.get({
        url: HISTORY_URL, readTimeout: 60000, connectTimeout: 20000,
        responseType: 'text',
      });
      const html = typeof r.data === 'string' ? r.data
                 : (r.data && r.data.data) || '';
      const draws = parseHistoryHtml(html);
      if (!draws.length) {
        toast('数据解析失败');
      } else {
        const res = mergeDraws(draws);
        renderAll();
        toast(res.added ? `已更新:新增 ${res.added} 期(共 ${res.total} 期)` : '数据已是最新');
      }
    } catch (e) {
      toast('更新失败:' + (e && e.message ? e.message : e));
    }
    if (btn) btn.disabled = false;
    return;
  }

  // ④ 远程 JSON
  const remote = state.cfg.remoteUrl.trim();
  if (remote) {
    try {
      const r = await fetch(remote, { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const res = mergeDraws(j.draws || []);
      renderAll();
      toast(res.added ? `已更新:新增 ${res.added} 期` : '数据已是最新');
    } catch (e) {
      toast('更新失败:' + e.message);
    }
    if (btn) btn.disabled = false;
    return;
  }

  // ⑤ 同源的 data/latest.json —— GitHub Actions 每天写入,零配置
  try {
    const r = await fetch('data/latest.json', { cache: 'no-cache' });
    if (r.ok) {
      const j = await r.json();
      if (j && j.draws && j.draws.length) {
        const res = mergeDraws(j.draws);
        renderAll();
        toast(res.added ? `已更新:新增 ${res.added} 期(共 ${res.total} 期)` : '数据已是最新');
        if (btn) btn.disabled = false;
        return;
      }
    }
  } catch (e) { /* 没有 latest.json → 继续兜底 */ }

  // ⑥ 没有可用更新源
  toast('没有可用更新源(需 data/latest.json 或在设置里填远程地址)');
  if (btn) btn.disabled = false;
}

function renderStamp() {
  if (!state.draws.length) return;
  const last = state.draws[state.draws.length - 1];
  const d = new Date(last.d + 'T00:00:00');
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  let stale = '';
  if (days >= 3) stale = ' · 已滞后 ' + days + ' 天';
  const el = $('#dataStamp');
  el.textContent = `${state.draws.length.toLocaleString()} 期 · 至 ${last.d}${stale}`;
  el.style.color = days >= 3 ? 'var(--critical)' : '';
}

// ---------- 工具 ----------
function nextDrawInfo() {
  const last = state.draws[state.draws.length - 1];
  if (!last) return null;
  const d = new Date(last.d + 'T00:00:00');
  do { d.setDate(d.getDate() + 1); } while (![0, 2, 4].includes(d.getDay()));  // 日/二/四
  const y = d.getFullYear();
  const sameYear = state.draws.filter(x => new Date(x.d + 'T00:00:00').getFullYear() === y).length;
  const issue = `20${String(y).slice(2)}${String(sameYear + 1).padStart(3, '0')}`;
  const fmt = `${y}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const wd = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return { issue, date: fmt, weekday: wd };
}

function comb(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1);
  return Math.round(r);
}

/** 历史评分:只用历史数据,给出每个红球的偏好分(越大越优先纳入覆盖) */
function ballScores(useModels) {
  const n = RED_N;
  const cnt = new Array(n).fill(0);
  const lastSeen = new Array(n).fill(-1);
  for (const d of state.draws) for (const x of d.r) cnt[x - 1]++;
  let score = cnt.map(c => c);
  if (useModels && state.draws.length >= 300) {
    // 遗漏回补偏好(弱权重):当前遗漏越大越优先
    const om = new Array(n).fill(0);
    for (let i = state.draws.length - 1; i >= 0; i--) {
      for (const x of state.draws[i].r) { if (lastSeen[x - 1] === -1) lastSeen[x - 1] = i; }
      if (i === 0) break;
    }
    const last = state.draws.length - 1;
    for (let b = 0; b < n; b++) {
      const gap = lastSeen[b] < 0 ? last + 1 : last - lastSeen[b];
      om[b] = Math.tanh(gap / 50);
      score[b] += 0.02 * om[b];
    }
  }
  return score;
}

/** 覆盖优先组注。支持任意注数:
 *   · n ≤ 5  : 5 注完全互不重叠 → 覆盖 30/33,P(命中≥1红球)=100%
 *   · n > 5  : 33 个球不够铺满 → 前 5 注仍不重叠,后续注用「新增覆盖优先 + 补齐」,
 *               保证每注都是合法 6 个号、整体覆盖仍是 33/33
 * 每次调用都会打乱同分球的顺序 → 点「生成」每次给出不同的一组。
 */
let _genSalt = 0;
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildTickets(useModels) {
  const n = state.cfg.nTickets;
  let score = ballScores(useModels);
  // 摊薄:32/33 是冷门号(没人当生日用)→ 中奖注数更少 → 分摊更多
  const eff = score.slice();
  if (state.cfg.dilutionAware !== false) {
    const cold = Math.log(1.134);   // 每多一个 1-31 号,一等奖注数 +13.4%(p<0.0001)
    for (let b = 0; b < RED_N; b++) if (b + 1 > 31) eff[b] += 0.35 * cold;
  }
  // 排序:冷门号优先,其余同分组内随机(每次点击都不同)
  const order = [];
  const preferred = [], others = [];
  for (const b of eff.map((v, i) => [v, i]).sort((a, b2) => b2[0] - a[0])) {
    (b[1] >= 31 ? preferred : others).push(b[1]);
  }
  const rnd = mulberry32((state.cfg.seed | 0) + (_genSalt++) * 7919);
  for (let i = others.length - 1; i > 0; i--) {       // Fisher-Yates
    const j = Math.floor(rnd() * (i + 1));
    [others[i], others[j]] = [others[j], others[i]];
  }
  order.push(...preferred, ...others);

  // 逐注分配:优先用还没被任何注用过的球(最大化新增覆盖)
  const used = new Set();
  const tickets = [];
  for (let i = 0; i < n; i++) {
    const pick = [];
    for (const b of order) {                 // 新覆盖优先
      if (pick.length >= PICK) break;
      if (!used.has(b) && !pick.includes(b)) { pick.push(b); used.add(b); }
    }
    if (pick.length < PICK) {                // 补齐(允许跨注重复)
      for (const b of order) {
        if (pick.length >= PICK) break;
        if (!pick.includes(b)) pick.push(b);
      }
    }
    // 内部用 0-based 索引,输出前转成 1-based 球号
    tickets.push(pick.slice(0, PICK).map(b => b + 1).sort((a, b2) => a - b2));
  }

  // 蓝球:摊开成 n 个不同的值。
  // 注意:蓝球的频次检验是 χ²=8.62 / p=0.90(**完全均匀,无任何偏差**),
  // 所以「历史高频蓝球」是纯噪声。固定用频次前 5 名既没有期望收益上的好处,
  // 又会让几百期都押同样几个蓝球。这里每次调用重新洗牌 —— 期望仍是 n/16,不变。
  const bc = new Array(BLUE_N).fill(0);
  for (const d of state.draws) bc[d.b - 1]++;
  const border = bc.map((c, i) => [c, i]).sort((a, b2) => b2[0] - a[0]).map(x => x[1]);
  const bpool = border.slice();
  for (let i = bpool.length - 1; i > 0; i--) {          // Fisher-Yates
    const j = Math.floor(rnd() * (i + 1));
    [bpool[i], bpool[j]] = [bpool[j], bpool[i]];
  }
  const blues = [];
  for (let i = 0; i < n; i++) {
    blues.push(state.cfg.spreadBlues === false
      ? bpool[0] + 1
      : bpool[i % BLUE_N] + 1);
  }
  return { tickets, blues };
}

function coverageStats(tickets, blues) {
  const all = new Set(); tickets.forEach(t => t.forEach(x => all.add(x)));
  let maxOv = 0;
  for (let a = 0; a < tickets.length; a++)
    for (let b = a + 1; b < tickets.length; b++)
      maxOv = Math.max(maxOv, tickets[a].filter(x => tickets[b].includes(x)).length);
  const rest = RED_N - all.size;
  const pGe1 = rest < PICK ? 1 : 1 - comb(rest, PICK) / comb(RED_N, PICK);
  const pSingle4 = (comb(PICK, 4) * comb(RED_N - PICK, PICK - 4)
    + comb(PICK, 5) * comb(RED_N - PICK, PICK - 5) + comb(PICK, 6)) / comb(RED_N, PICK);
  return {
    distinct: all.size, maxOv, blues: new Set(blues).size,
    pGe1, pGe4: 1 - Math.pow(1 - pSingle4, tickets.length),
    pBlue: new Set(blues).size / BLUE_N,
  };
}

// ---------- 渲染 ----------
function renderAll() {
  const info = nextDrawInfo();
  if (info) {
    $('#targetIssue').textContent = info.issue;
    $('#targetDate').textContent = `${info.date} 周${info.weekday} 开奖`;
  }
  renderTickets();
  renderEV();
  renderFacts();
  renderTrack();
  renderLog();
}

function renderTickets() {
  const { tickets, blues } = buildTickets(state.cfg.useModels);
  const cov = coverageStats(tickets, blues);
  const ol = $('#tickets'); ol.innerHTML = '';
  tickets.forEach((t, i) => {
    const li = document.createElement('li');
    li.className = 'ticket';
    const idx = document.createElement('span');
    idx.className = 'ticket-idx';
    idx.textContent = `第 ${i + 1} 注`;
    const balls = document.createElement('div');
    balls.className = 'balls';
    t.forEach(x => {
      const s = document.createElement('span');
      s.className = 'ball'; s.textContent = String(x).padStart(2, '0');
      balls.appendChild(s);
    });
    const sep = document.createElement('span'); sep.className = 'ball sep';
    const b = document.createElement('span');
    b.className = 'ball b'; b.textContent = String(blues[i]).padStart(2, '0');
    balls.appendChild(sep); balls.appendChild(b);
    li.appendChild(idx); li.appendChild(balls);
    ol.appendChild(li);
  });

  $('#coverage').innerHTML = `
    <div class="cov-item"><div class="k">覆盖红球</div><div class="v">${cov.distinct}<small>/33</small></div></div>
    <div class="cov-item"><div class="k">两注重叠</div><div class="v">${cov.maxOv}</div></div>
    <div class="cov-item"><div class="k">覆盖蓝球</div><div class="v">${cov.blues}<small>/16</small></div></div>
    <div class="cov-item"><div class="k">投入/期</div><div class="v">${(tickets.length * PRICE).toFixed(0)}<small> 元</small></div></div>
    <div class="cov-item"><div class="k">P(≥1红球)</div><div class="v">${(cov.pGe1 * 100).toFixed(2)}<small>%</small></div></div>
    <div class="cov-item"><div class="k">P(≥4红球)</div><div class="v">${(cov.pGe4 * 100).toFixed(3)}<small>%</small></div></div>
    <div class="cov-item"><div class="k">P(中蓝球)</div><div class="v">${(cov.pBlue * 100).toFixed(2)}<small>%</small></div></div>
  `;
  state.lastTickets = { tickets, blues, cov };
}

function renderEV() {
  const row = $('#evRow'), note = $('#evNote');
  if (!state.cfg.showEV || !state.lastTickets) { row.innerHTML = ''; note.textContent = ''; return; }
  const n = state.lastTickets.tickets.length;
  const TOT = comb(RED_N, PICK);
  const pk = (k) => comb(PICK, k) * comb(RED_N - PICK, PICK - k) / TOT;   // 命中 k 个红球的概率
  const b = 1 / BLUE_N;
  const v5 = (pk(5) * b * 3000          // 三等奖 5红+1蓝
            + pk(5) * (1 - b) * 200      // 四等奖 5红+0蓝
            + pk(4) * b * 200            // 四等奖 4红+1蓝
            + pk(4) * (1 - b) * 10       // 五等奖 4红+0蓝
            + pk(3) * b * 10);           // 五等奖 3红+1蓝
  const v6 = (pk(2) + pk(1) + pk(0)) * b * 5;   // 六等奖
  const per = v5 + v6;
  const back = n * per, cost = n * PRICE;
  row.innerHTML = `
    <div class="kpi"><div class="k">每期期望回收</div><div class="v">${back.toFixed(2)}</div>
      <div class="d">投入 ${cost.toFixed(0)} 元</div></div>
    <div class="kpi"><div class="k">每期期望净</div><div class="v" style="color:var(--critical)">${(back - cost).toFixed(2)}</div>
      <div class="d down">年化 ${((back - cost) * 156).toFixed(0)} 元</div></div>
  `;
  note.textContent = '覆盖策略提高的是「中奖频率」,不是「期望收益」。期望收益只由注数决定:'
    + '每注期望回收 0.4863 元,投入 2 元。';
}

function renderFacts() {
  $('#historyFacts').innerHTML = `
    <li><b>决定覆盖哪 30 个号</b> —— 排序偏好,对中奖率贡献 <b>0</b></li>
    <li><b>摊薄</b> —— 优先纳入 32/33(冷门号,别人不爱买):
      每多一个 1-31 号,一等奖中奖注数 +13.4%(p&lt;0.0001)→ 万一中了一二等奖分摊少一点</li>
    <li><b>算准期望值、推算期号、结算留痕</b></li>
    <li style="color:var(--text-secondary)">✗ <b>预测开奖号码做不到</b>:
      3,532 期 × 26 条策略检验,Holm 校正后 0 条显著,PBO=0.5955</li>
  `;
}

function renderTrack() {
  const t = state.track;
  const kpis = $('#trackKpis');
  if (!t.length) {
    kpis.innerHTML = `<div class="kpi" style="grid-column:1/-1"><div class="k">尚无结算记录</div>
      <div class="v" style="font-size:15px;font-weight:500;color:var(--text-secondary)">
      在「选号」页生成并留痕,开奖后回来点「结算已开奖」</div></div>`;
    $('#chartWrap').innerHTML = '';
    $('#tableWrap').innerHTML = '';
    $('#trackNote').textContent = '';
    return;
  }
  const n = t.length;
  const avgR = t.reduce((s, x) => s + x.red_hits, 0) / n;
  const blueRate = t.reduce((s, x) => s + x.blue_hit, 0) / n;
  const ge4 = t.filter(x => x.red_hits >= 4).length;
  const dR = avgR - EXP_HITS, dB = blueRate - EXP_BLUE;
  const sgn = (v, good) => v > 0 ? (good ? 'up' : 'down') : (good ? 'down' : 'up');
  kpis.innerHTML = `
    <div class="kpi"><div class="k">已结算注数</div><div class="v">${n}</div>
      <div class="d">${new Set(t.map(x => x.target_issue)).size} 期</div></div>
    <div class="kpi"><div class="k">红球平均命中</div><div class="v">${avgR.toFixed(3)}</div>
      <div class="d ${sgn(dR, true)}">${dR >= 0 ? '+' : ''}${dR.toFixed(3)} vs 随机 ${EXP_HITS.toFixed(3)}</div></div>
    <div class="kpi"><div class="k">蓝球命中率</div><div class="v">${(blueRate * 100).toFixed(2)}%</div>
      <div class="d ${sgn(dB, true)}">${dB >= 0 ? '+' : ''}${(dB * 100).toFixed(2)}pt vs 随机 6.25%</div></div>
    <div class="kpi"><div class="k">命中 ≥4 红球</div><div class="v">${ge4}</div>
      <div class="d">随机期望 ${(n * 0.004901).toFixed(1)} 次</div></div>
  `;

  // 累计平均命中曲线
  const running = [];
  let sum = 0;
  t.forEach((x, i) => { sum += x.red_hits; running.push({ i: i + 1, v: sum / (i + 1), issue: x.target_issue }); });
  drawRunningChart(running);

  // 表格视图孪生
  const rows = running.map((r, i) =>
    `<tr><td>${r.issue}</td><td class="num">${t[i].red_hits}</td><td class="num">${r.v.toFixed(4)}</td></tr>`).join('');
  $('#tableWrap').innerHTML = `<table><thead><tr><th>期号</th><th class="num">命中红球</th><th class="num">累计平均</th></tr></thead><tbody>${rows}</tbody></table>`;

  $('#trackNote').textContent =
    `随机选号的期望命中是 ${EXP_HITS.toFixed(4)} 个红球。样本还很小,`
    + `曲线在基线附近随机游走属于正常 —— 这正是「无法与随机区分」的样子。`;

  const det = t.map(x => `<tr><td>${x.target_issue}</td><td>${x.pick.map(v => String(v).padStart(2, '0')).join(' ')}</td>
    <td>${x.blue}</td><td class="num">${x.red_hits}</td><td class="num">${x.blue_hit}</td></tr>`).join('');
  $('#detailWrap').innerHTML = `<table><thead><tr><th>期号</th><th>我选的 6 个</th><th>蓝</th>
    <th class="num">命中红球</th><th class="num">中蓝</th></tr></thead><tbody>${det}</tbody></table>`;
}

/** 单一数据系列 → 无图例框;端点直接标注;阈值线直接标注 */
function drawRunningChart(running) {
  const W = 700, H = 260, M = { t: 16, r: 18, b: 30, l: 44 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const wrap = $('#chartWrap');
  wrap.innerHTML = '';
  if (running.length < 2) { wrap.innerHTML = '<p class="note">至少结算 2 注才有曲线。</p>'; return; }

  const ys = running.map(r => r.v).concat([EXP_HITS]);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = Math.max(0.15, (hi - lo) * 0.22);
  lo -= pad; hi += pad;
  const X = i => M.l + (running.length === 1 ? iw / 2 : (i / (running.length - 1)) * iw);
  const Y = v => M.t + ih - ((v - lo) / (hi - lo)) * ih;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '累计平均红球命中随期数变化,横线为随机选号期望 1.0909');

  // 网格(实线细线,recessive)
  const ticks = 4;
  for (let k = 0; k <= ticks; k++) {
    const v = lo + (hi - lo) * k / ticks;
    const ln = document.createElementNS(svg.namespaceURI, 'line');
    ln.setAttribute('x1', M.l); ln.setAttribute('x2', M.l + iw);
    ln.setAttribute('y1', Y(v)); ln.setAttribute('y2', Y(v));
    ln.setAttribute('class', 'grid-line');
    svg.appendChild(ln);
    const tx = document.createElementNS(svg.namespaceURI, 'text');
    tx.setAttribute('x', M.l - 8); tx.setAttribute('y', Y(v) + 3.5);
    tx.setAttribute('text-anchor', 'end'); tx.setAttribute('class', 'tick-text');
    tx.textContent = v.toFixed(2);
    svg.appendChild(tx);
  }
  // 阈值线(随机期望)—— 实线,比网格深一档,直接标注
  const rl = document.createElementNS(svg.namespaceURI, 'line');
  rl.setAttribute('x1', M.l); rl.setAttribute('x2', M.l + iw);
  rl.setAttribute('y1', Y(EXP_HITS)); rl.setAttribute('y2', Y(EXP_HITS));
  rl.setAttribute('class', 'ref-line');
  svg.appendChild(rl);
  const rt = document.createElementNS(svg.namespaceURI, 'text');
  rt.setAttribute('x', M.l + iw - 2); rt.setAttribute('y', Y(EXP_HITS) + 14);
  rt.setAttribute('text-anchor', 'end');
  rt.setAttribute('class', 'ref-text');
  rt.textContent = `随机期望 ${EXP_HITS.toFixed(4)}`;
  svg.appendChild(rt);

  // 主线 2px
  const path = running.map((r, i) => `${i ? 'L' : 'M'}${X(i).toFixed(2)},${Y(r.v).toFixed(2)}`).join('');
  const pl = document.createElementNS(svg.namespaceURI, 'path');
  pl.setAttribute('d', path); pl.setAttribute('class', 'series-line');
  svg.appendChild(pl);

  // 端点 marker(r=4 + 2px surface ring)+ 直接标注
  const last = running[running.length - 1];
  const dot = document.createElementNS(svg.namespaceURI, 'circle');
  dot.setAttribute('cx', X(running.length - 1)); dot.setAttribute('cy', Y(last.v));
  dot.setAttribute('r', 4.5); dot.setAttribute('class', 'end-dot');
  svg.appendChild(dot);
  const lb = document.createElementNS(svg.namespaceURI, 'text');
  lb.setAttribute('x', X(running.length - 1) - 6);
  lb.setAttribute('y', Y(last.v) - 12);
  lb.setAttribute('text-anchor', 'end'); lb.setAttribute('class', 'label-text');
  lb.textContent = last.v.toFixed(3);
  svg.appendChild(lb);

  // x 轴刻度
  const xa = document.createElementNS(svg.namespaceURI, 'line');
  xa.setAttribute('x1', M.l); xa.setAttribute('x2', M.l + iw);
  xa.setAttribute('y1', M.t + ih); xa.setAttribute('y2', M.t + ih);
  xa.setAttribute('class', 'axis-line');
  svg.appendChild(xa);
  [0, Math.floor(running.length / 2), running.length - 1].forEach((idx, k, arr) => {
    if (k > 0 && idx === arr[1] && running.length < 4) return;
    const tx = document.createElementNS(svg.namespaceURI, 'text');
    tx.setAttribute('x', X(idx)); tx.setAttribute('y', M.t + ih + 16);
    tx.setAttribute('text-anchor', k === 0 ? 'start' : k === arr.length - 1 ? 'end' : 'middle');
    tx.setAttribute('class', 'tick-text');
    tx.textContent = running[idx].issue;
    svg.appendChild(tx);
  });

  // 悬停:十字线 + tooltip
  const hover = document.createElementNS(svg.namespaceURI, 'g');
  const ch = document.createElementNS(svg.namespaceURI, 'line');
  ch.setAttribute('class', 'crosshair'); ch.setAttribute('y1', M.t); ch.setAttribute('y2', M.t + ih);
  ch.setAttribute('opacity', 0);
  const hd = document.createElementNS(svg.namespaceURI, 'circle');
  hd.setAttribute('r', 4.5); hd.setAttribute('class', 'end-dot'); hd.setAttribute('opacity', 0);
  hover.appendChild(ch); hover.appendChild(hd);
  svg.appendChild(hover);

  const hit = document.createElementNS(svg.namespaceURI, 'rect');
  hit.setAttribute('x', M.l); hit.setAttribute('y', M.t);
  hit.setAttribute('width', iw); hit.setAttribute('height', ih);
  hit.setAttribute('class', 'hit-area');
  svg.appendChild(hit);

  const tip = document.createElement('div');
  tip.className = 'tooltip'; tip.style.display = 'none';
  wrap.appendChild(tip); wrap.style.position = 'relative';

  hit.addEventListener('pointermove', (ev) => {
    const r = svg.getBoundingClientRect();
    const px = (ev.clientX - r.left) / r.width * W;
    let best = 0, bd = 1e9;
    for (let i = 0; i < running.length; i++) {
      const d = Math.abs(X(i) - px);
      if (d < bd) { bd = d; best = i; }
    }
    const rr = running[best];
    ch.setAttribute('x1', X(best)); ch.setAttribute('x2', X(best)); ch.setAttribute('opacity', 1);
    hd.setAttribute('cx', X(best)); hd.setAttribute('cy', Y(rr.v)); hd.setAttribute('opacity', 1);
    tip.innerHTML = `${rr.issue} 期<br>累计平均命中 <b>${rr.v.toFixed(4)}</b><br>`
      + `随机期望 ${EXP_HITS.toFixed(4)}`;
    tip.style.display = 'block';
    const tw = tip.offsetWidth, lx = (X(best) / W) * r.width;
    tip.style.left = Math.max(0, Math.min(r.width - tw, lx - tw / 2)) + 'px';
    tip.style.top = Math.max(0, (Y(rr.v) / H) * r.height - 58) + 'px';
  });
  hit.addEventListener('pointerleave', () => {
    ch.setAttribute('opacity', 0); hd.setAttribute('opacity', 0); tip.style.display = 'none';
  });

  wrap.appendChild(svg);
}

function renderLog() {
  const rows = state.log.slice().reverse().map(x => `<tr>
    <td>${x.target_issue}</td><td>${x.log_time}</td>
    <td>${x.pick.map(v => String(v).padStart(2, '0')).join(' ')}</td>
    <td>${x.blue}</td><td>${x.settled ? x.red_hits + ' / ' + x.blue_hit : '待开奖'}</td></tr>`).join('');
  $('#logWrap').innerHTML = state.log.length
    ? `<table><thead><tr><th>目标期号</th><th>留痕时间</th><th>我选的 6 个</th><th>蓝</th><th>结算</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="note">还没有留痕。</p>';
}

// ---------- 交互 ----------
function bindUI() {
  $$('.tab').forEach(b => b.addEventListener('click', () => switchView(b.dataset.view)));
  window.addEventListener('hashchange', () => switchView((location.hash || '#gen').slice(1)));
  switchView((location.hash || '#gen').slice(1));

  $('#genBtn').addEventListener('click', () => {
    renderTickets(); renderEV();
    if (state.cfg.autoLog) {
      const info = nextDrawInfo();
      const { tickets, blues } = state.lastTickets;
      const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
      tickets.forEach((t, i) => {
        state.log.push({
          log_time: stamp, target_issue: info.issue, target_date: info.date,
          pick: t.slice().sort((a, b) => a - b), blue: blues[i], settled: false,
        });
      });
      LS.set('log', state.log);
      renderLog();
      toast(`已留痕 ${tickets.length} 注 → ${info.issue} 期`);
    } else {
      toast('已生成');
    }
  });

  $('#useModels').addEventListener('change', (e) => {
    state.cfg.useModels = e.target.checked; saveCfg(); renderTickets(); renderEV();
  });

  $('#nTickets').addEventListener('change', (e) => {
    state.cfg.nTickets = Math.max(1, Math.min(50, +e.target.value || 5));
    e.target.value = state.cfg.nTickets; saveCfg(); renderTickets(); renderEV();
  });
  $('#remoteUrl').addEventListener('change', async (e) => {
    state.cfg.remoteUrl = e.target.value.trim(); saveCfg();
    await loadHistory(); renderAll(); toast('数据源已更新');
  });
  $('#autoLog').addEventListener('change', (e) => { state.cfg.autoLog = e.target.checked; saveCfg(); });
  $('#showEV').addEventListener('change', (e) => { state.cfg.showEV = e.target.checked; saveCfg(); renderEV(); });

  $('#themeBtn').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    state.cfg.theme = next; saveCfg(); renderTrack();
  });

  $('#cmpBtn').addEventListener('click', runCompare);
  $('#updateBtn').addEventListener('click', () => updateData(true));
  $('#settleBtn').addEventListener('click', settle);
  $('#clearLogBtn').addEventListener('click', async () => {
    const ok = await askConfirm('清空所有留痕记录?此操作不可撤销。');
    if (!ok) { toast('已取消'); return; }
    state.log = []; LS.set('log', []); renderLog(); toast('留痕已清空');
  });
  $('#exportBtn').addEventListener('click', exportCsv);
  $('#confirmCancel').addEventListener('click', () => closeConfirm(false));
  $('#confirmOk').addEventListener('click', () => closeConfirm(true));
  $('#confirmBox').addEventListener('click', (e) => {
    if (e.target.id === 'confirmBox') closeConfirm(false);
  });
  $('#exportCancel').addEventListener('click', () => { $('#exportBox').hidden = true; });
  $('#exportCopy').addEventListener('click', async () => {
    const ta = $('#exportText');
    ta.select();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(ta.value);
      } else {
        document.execCommand('copy');
      }
      toast('已复制到剪贴板');
    } catch (e) {
      toast('复制失败,请手动长按选择');
    }
  });
  $('#tableToggle').addEventListener('click', (e) => {
    const tw = $('#tableWrap'), cw = $('#chartWrap');
    const showTable = tw.hidden;
    tw.hidden = !showTable; cw.hidden = showTable;
    e.target.textContent = showTable ? '图表视图' : '表格视图';
  });
}

function runCompare() {
  const out = $('#cmpOut');
  const A = buildTickets(true), B = buildTickets(false);
  const ca = coverageStats(A.tickets, A.blues), cb = coverageStats(B.tickets, B.blues);
  const list = (label, r) => `
    <div style="margin-top:10px">
      <div style="font-size:12.5px;font-weight:600;margin-bottom:6px">${label}</div>
      ${r.tickets.map((t, i) => `<div style="font-size:12.5px;color:var(--text-secondary);font-variant-numeric:tabular-nums">
        第${i + 1}注 ${t.map(x => String(x).padStart(2, '0')).join(' ')} + 蓝 ${String(r.blues[i]).padStart(2, '0')}</div>`).join('')}
      <div style="font-size:12.5px;margin-top:6px">覆盖红球 <b>${r.c.distinct}/33</b> ·
        两两重叠 <b>${r.c.maxOv}</b> · P(≥1红球) <b>${(r.c.pGe1 * 100).toFixed(2)}%</b> ·
        P(≥4红球) <b>${(r.c.pGe4 * 100).toFixed(3)}%</b></div>
    </div>`;
  out.hidden = false;
  out.innerHTML = `
    <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
      <div style="font-size:13px;font-weight:600;margin-bottom:6px">对照实验:开 / 关历史数据</div>
      ${list('A · 用历史模型排序', { tickets: A.tickets, blues: A.blues, c: ca })}
      ${list('B · 完全不用历史', { tickets: B.tickets, blues: B.blues, c: cb })}
      <p class="note">两组号码完全不同,但<b>中奖概率完全相同</b>。因为开奖是 33 选 6 的均匀抽样、
        与你的选择独立 →「覆盖哪 30 个号」对中奖概率的影响 = 0。</p>
    </div>`;
}

function settle() {
  const byIssue = {};
  for (const d of state.draws) byIssue[d.i] = d;
  let n = 0;
  state.log.forEach(l => {
    if (l.settled) return;
    const d = byIssue[l.target_issue];
    if (!d) return;
    const rh = l.pick.filter(x => d.r.includes(x)).length;
    const bh = l.blue === d.b ? 1 : 0;
    l.settled = true; l.red_hits = rh; l.blue_hit = bh;
    state.track.push({ target_issue: l.target_issue, pick: l.pick, blue: l.blue, red_hits: rh, blue_hit: bh });
    n++;
  });
  LS.set('log', state.log); LS.set('track', state.track);
  renderTrack(); renderLog();
  toast(n ? `结算了 ${n} 注` : '没有可结算的(目标期还没开奖)');
}

/** 应用内确认框(替代原生 confirm —— Android WebView 默认不实现它) */
let _confirmResolve = null;
function askConfirm(msg) {
  return new Promise((resolve) => {
    _confirmResolve = resolve;
    $('#confirmMsg').textContent = msg;
    $('#confirmBox').hidden = false;
  });
}
function closeConfirm(v) {
  $('#confirmBox').hidden = true;
  const r = _confirmResolve;
  _confirmResolve = null;
  if (r) r(v);
}

function exportCsv() {
  if (!state.log.length) { toast('没有留痕可导出'); return; }
  const head = 'log_time,target_issue,target_date,pick,blue,red_hits,blue_hit';
  const body = state.log.map(l =>
    [l.log_time, l.target_issue, l.target_date,
     l.pick.map(x => String(x).padStart(2, '0')).join(' '), l.blue,
     l.settled ? l.red_hits : '', l.settled ? l.blue_hit : ''].join(',')).join('\n');
  const csv = '﻿' + head + '\n' + body;
  // WebView 里没有下载管理器,Blob 下载常常无效 → 同时提供面板 + 复制
  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ssq_predictions_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) { /* 忽略,下面走面板 */ }
  $('#exportText').value = csv;
  $('#exportBox').hidden = false;
}

function switchView(view) {
  if (!document.querySelector('#view-' + view)) view = 'gen';
  $$('.tab').forEach(x => x.classList.toggle('is-active', x.dataset.view === view));
  $$('.view').forEach(v => v.hidden = true);
  $('#view-' + view).hidden = false;
  if (location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
  window.scrollTo(0, 0);
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200);
}

function applyTheme() {
  if (state.cfg.theme && state.cfg.theme !== 'auto')
    document.documentElement.setAttribute('data-theme', state.cfg.theme);
  else document.documentElement.setAttribute('data-theme', 'auto');
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
