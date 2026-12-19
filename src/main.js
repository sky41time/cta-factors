// CTA 多因子看板 — 应用入口（零框架、零构建，原生 ES Module）

import { TF_IDS, TF_LABELS, TF_TTL, loadBars } from './data.js';
import { analyze, GROUPS, GROUP_BY_ID, FACTOR_BY_ID, fmtRaw } from './factors.js';
import { EQUITY_UNIVERSE, DEFAULT_WATCHLIST } from './universe.js';

const LS_KEY = 'cta-factors.watchlist.v1';
const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'crypto', label: '加密' },
  { id: 'equity', label: '美股' },
];

const $ = (id) => document.getElementById(id);
const clamp1 = (x) => Math.max(-1, Math.min(1, x));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ───────────────────────────── 状态 ─────────────────────────────

const state = {
  watchlist: loadWatchlist(),
  filter: 'all',
  selected: null,
  data: {}, // symbol -> { tfs: { tfId: { status, result, error, meta, at } } }
  collapsed: new Set(),
  modalFactor: null,
};
state.selected = state.watchlist[0]?.symbol || null;

function loadWatchlist() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (Array.isArray(raw) && raw.length) {
      const list = raw.filter(
        (x) => x && typeof x.symbol === 'string' && /^[A-Z0-9][A-Z0-9.\-]{0,11}$/.test(x.symbol) && (x.kind === 'crypto' || x.kind === 'equity'),
      );
      if (list.length) return list;
    }
  } catch { /* 忽略损坏的本地存储 */ }
  return DEFAULT_WATCHLIST.map((x) => ({ ...x }));
}

function saveWatchlist() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state.watchlist)); } catch { /* 隐私模式等 */ }
}

const kindOf = (symbol) => state.watchlist.find((x) => x.symbol === symbol)?.kind || (symbol.endsWith('USDT') ? 'crypto' : 'equity');
const displayName = (item) => (item.kind === 'crypto' ? item.symbol.replace(/USDT$/, '') : item.symbol);
const matchFilter = (item) => state.filter === 'all' || item.kind === state.filter;

// ───────────────────────────── 工具 ─────────────────────────────

const pad2 = (x) => String(x).padStart(2, '0');
function fmtTime(ms) {
  const d = new Date(ms);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function fmtClock(ms) {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
function fmtPrice(c) {
  if (!Number.isFinite(c)) return '—';
  if (c >= 1000) return c.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (c >= 1) return c.toFixed(4).replace(/0{1,2}$/, '');
  return c.toPrecision(4);
}
const probClass = (prob) => (prob >= 0.65 ? 'long' : prob <= 0.35 ? 'short' : 'mid');
const probTag = (prob) => (prob >= 0.65 ? '偏多' : prob <= 0.35 ? '偏空' : '中性');

function mapError(err) {
  const msg = String(err?.message || err || '加载失败');
  if (msg === 'NO_DATA') return '暂无缓存数据（等待每小时定时抓取）';
  if (msg === 'NO_TF') return '该周期暂无数据';
  if (msg === '无效的交易对') return '无效的交易对';
  if (msg.includes('Failed to fetch') || msg === '网络不可用') return '网络不可用';
  if (msg.toLowerCase().includes('abort')) return '请求超时';
  return msg;
}

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('show'); el.hidden = true; }, 2200);
}

// ───────────────────────────── 数据加载 ─────────────────────────────

/**
 * 确保某个标的的若干周期已加载（遵守 TTL；force 时忽略 TTL 但不会重复并发）。
 */
function ensure(symbol, tfIds, opts = {}) {
  const kind = kindOf(symbol);
  const rec = state.data[symbol] || (state.data[symbol] = { tfs: {} });
  const jobs = [];
  for (const tf of tfIds) {
    const cur = rec.tfs[tf];
    const now = Date.now();
    if (cur && cur.status === 'loading') continue;
    if (!opts.force && cur) {
      if (cur.status === 'ok' && now - cur.at < TF_TTL[tf]) continue;
      if (cur.status === 'error' && now - cur.at < 15000) continue;
    }
    rec.tfs[tf] = { ...(cur || {}), status: 'loading', at: now };
    jobs.push(
      loadBars(symbol, kind, tf)
        .then(({ bars, meta }) => {
          rec.tfs[tf] = { status: 'ok', at: Date.now(), result: analyze(bars, tf), meta };
        })
        .catch((err) => {
          const message = mapError(err);
          if (cur?.status === 'ok' && cur.result) {
            // 保留上次成功结果，短时间后重试
            rec.tfs[tf] = { status: 'ok', at: Date.now() - TF_TTL[tf] + 15000, result: cur.result, meta: cur.meta, staleError: message };
          } else {
            rec.tfs[tf] = { status: 'error', at: Date.now(), error: message };
          }
        })
        .finally(scheduleRender),
    );
  }
  if (jobs.length) scheduleRender();
  return Promise.all(jobs);
}

function selectSymbol(symbol) {
  if (!symbol) return;
  state.selected = symbol;
  ensure(symbol, TF_IDS);
  scheduleRender();
}

// ───────────────────────────── 渲染 ─────────────────────────────

let rafPending = false;
function scheduleRender() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    renderAll();
  });
}

function renderAll() {
  renderChips();
  renderOverview();
  renderMatrix();
  renderUpdatedAt();
  renderModal();
}

function renderChips() {
  const counts = { all: state.watchlist.length, crypto: 0, equity: 0 };
  for (const it of state.watchlist) counts[it.kind]++;
  $('filter-tabs').innerHTML = FILTERS.map(
    (f) => `<button type="button" class="tab${state.filter === f.id ? ' active' : ''}" data-filter="${f.id}">${f.label}<span class="tab-n">${counts[f.id]}</span></button>`,
  ).join('');
  const items = state.watchlist.filter(matchFilter);
  $('watchlist').innerHTML = items.length
    ? items.map((it) => {
      const active = it.symbol === state.selected ? ' active' : '';
      return `<div class="chip${active}" data-symbol="${esc(it.symbol)}" role="button" tabindex="0">
        <i class="chip-dot ${it.kind === 'equity' ? 'eq' : 'cr'}"></i>
        <span class="chip-name">${esc(displayName(it))}</span>
        <span class="chip-del" data-del="${esc(it.symbol)}" title="移除自选" role="button" aria-label="移除 ${esc(displayName(it))}">×</span>
      </div>`;
    }).join('')
    : '<span class="empty-note">该分类下暂无自选，可在右侧添加</span>';
}

function cardHtml({ item, rec }) {
  const d1 = rec?.tfs?.['1d'];
  const res = d1?.status === 'ok' ? d1.result : null;
  const active = item.symbol === state.selected ? ' active' : '';
  const kindCls = item.kind === 'equity' ? 'equity' : 'crypto';
  const kindTxt = item.kind === 'equity' ? '美股' : '加密';
  const sym = esc(item.symbol);
  const label = esc(displayName(item));

  if (res?.composite) {
    const { prob, score } = res.composite;
    const bars = TF_IDS.map((tf) => {
      const c = rec.tfs[tf]?.status === 'ok' ? rec.tfs[tf].result?.composite : null;
      const cls = c ? probClass(c.prob) : 'none';
      const w = c ? Math.max(4, Math.round(c.prob * 100)) : 0;
      return `<span class="mini mini-${cls}"><i style="width:${w}%"></i></span>`;
    }).join('');
    const tfl = TF_IDS.map((tf) => {
      const c = rec.tfs[tf]?.status === 'ok' ? rec.tfs[tf].result?.composite : null;
      return `<span>${c ? Math.round(c.prob * 100) : '–'}</span>`;
    }).join('');
    return `<div class="ocard${active}" data-symbol="${sym}" role="button" tabindex="0" aria-label="${label} 日线偏多概率 ${Math.round(prob * 100)}%">
      <div class="ocard-top"><span class="ocard-sym">${label}</span><span class="kind-badge ${kindCls}">${kindTxt}</span></div>
      <div class="ocard-prob ${probClass(prob)}"><span class="num">${Math.round(prob * 100)}</span><span class="pct">% 偏多</span></div>
      <div class="ocard-bars">${bars}</div>
      <div class="ocard-tfs">${tfl}</div>
      <div class="ocard-foot"><span>日线综合</span><span class="mono">S ${score >= 0 ? '+' : '−'}${Math.abs(score).toFixed(2)}</span></div>
    </div>`;
  }
  if (d1?.status === 'error') {
    return `<div class="ocard ocard-err${active}" data-symbol="${sym}" role="button" tabindex="0">
      <div class="ocard-top"><span class="ocard-sym">${label}</span><span class="kind-badge ${kindCls}">${kindTxt}</span></div>
      <div class="ocard-empty">暂无数据</div>
      <div class="ocard-msg">${esc(d1.error)}</div>
    </div>`;
  }
  return `<div class="ocard ocard-loading${active}" data-symbol="${sym}">
    <div class="ocard-top"><span class="ocard-sym">${label}</span><span class="kind-badge ${kindCls}">${kindTxt}</span></div>
    <div class="sk sk-lg"></div><div class="sk sk-sm"></div><div class="sk sk-sm"></div>
  </div>`;
}

function renderOverview() {
  const entries = state.watchlist.filter(matchFilter).map((item) => ({ item, rec: state.data[item.symbol] }));
  const scoreOf = (e) => {
    const d1 = e.rec?.tfs?.['1d'];
    return d1?.status === 'ok' && d1.result?.composite ? d1.result.composite.prob : -1;
  };
  entries.sort((a, b) => scoreOf(b) - scoreOf(a));
  $('overview').innerHTML = entries.length
    ? entries.map(cardHtml).join('')
    : '<div class="empty-note">该分类下暂无自选</div>';
}

function cellHtml(f, tf, rec) {
  const st = rec?.tfs?.[tf];
  const r = st?.status === 'ok' ? st.result?.results?.[f.id] : null;
  if (r && r.signal != null) {
    const s = clamp1(r.signal);
    const cls = s > 0.04 ? 'long' : s < -0.04 ? 'short' : 'flat';
    const a = cls === 'flat' ? '1' : (0.14 + 0.58 * Math.abs(s)).toFixed(2);
    const txt = cls === 'long' ? `+${s.toFixed(2)}` : cls === 'short' ? `−${Math.abs(s).toFixed(2)}` : '0.00';
    let tip = `${f.name} · ${TF_LABELS[tf]} K 线\n信号：${s >= 0 ? '+' : '−'}${Math.abs(s).toFixed(3)}（−1 空 / +1 多）\n${f.rawLabel}：${fmtRaw(f, r.raw)}`;
    if (r.hit) tip += `\n样本命中率：${(r.hit.rate * 100).toFixed(1)}%（${r.hit.total} 个样本，前瞻 ${st.result?.horizon ?? '—'} 根 K 线）`;
    if (st.staleError) tip += `\n（本次刷新失败，显示上次数据：${st.staleError}）`;
    return `<td><div class="cell ${cls}" style="--a:${a}" title="${esc(tip)}">${txt}</div></td>`;
  }
  if (st?.status === 'error') return `<td><div class="cell error" title="${esc(st.error)}">—</div></td>`;
  if (st?.status === 'ok') return `<td><div class="cell flat" title="预热期：样本不足，暂无信号">·</div></td>`;
  return `<td><div class="cell loading" aria-hidden="true"></div></td>`;
}

function groupCellHtml(g, tf, rec) {
  const st = rec?.tfs?.[tf];
  if (st?.status === 'ok') {
    const res = st.result?.results || {};
    const vals = g.factors.map((f) => res[f.id]?.signal).filter((v) => v != null);
    if (vals.length) {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      const cls = avg > 0.04 ? 'long' : avg < -0.04 ? 'short' : 'flat';
      const a = cls === 'flat' ? '1' : (0.05 + 0.3 * Math.abs(avg)).toFixed(2);
      const txt = cls === 'long' ? `+${avg.toFixed(2)}` : cls === 'short' ? `−${Math.abs(avg).toFixed(2)}` : '0.00';
      return `<td><div class="gcell ${cls}" style="--a:${a}" title="${g.name}类均值 ${avg >= 0 ? '+' : '−'}${Math.abs(avg).toFixed(3)}（${vals.length} 个有效因子）">${txt}</div></td>`;
    }
    return '<td><div class="gcell flat" title="该组暂无有效信号">·</div></td>';
  }
  if (st?.status === 'error') return `<td><div class="gcell error" title="${esc(st.error)}">—</div></td>`;
  return '<td><div class="gcell loading" aria-hidden="true"></div></td>';
}

function probCellHtml(tf, rec) {
  const st = rec?.tfs?.[tf];
  if (st?.status === 'ok' && st.result?.composite) {
    const c = st.result.composite;
    const tip = `S = ${c.score >= 0 ? '+' : '−'}${Math.abs(c.score).toFixed(3)}\n类别均值 ${c.raw >= 0 ? '+' : '−'}${Math.abs(c.raw).toFixed(3)} × 分散乘数 ${c.mult.toFixed(2)}（有效因子 ${c.nValid} 个）\n样本数 ${st.result.bars} 根 K 线`;
    return `<td><div class="prob-pill ${probClass(c.prob)}" title="${esc(tip)}"><span class="prob-val">${Math.round(c.prob * 100)}%</span><span class="prob-tag">${probTag(c.prob)}</span></div></td>`;
  }
  if (st?.status === 'error') return `<td><div class="cell error" title="${esc(st.error)}">—</div></td>`;
  return '<td><div class="cell loading" aria-hidden="true"></div></td>';
}

function renderMatrix() {
  const sym = state.selected;
  const titleEl = $('matrix-title');
  const kindEl = $('matrix-kind');
  const metaEl = $('matrix-meta');
  const tableEl = $('matrix');
  if (!sym) {
    titleEl.textContent = '—';
    kindEl.textContent = '';
    kindEl.className = 'kind-badge';
    metaEl.textContent = '';
    tableEl.innerHTML = '';
    return;
  }
  const item = state.watchlist.find((x) => x.symbol === sym) || { symbol: sym, kind: kindOf(sym) };
  const rec = state.data[sym];

  titleEl.textContent = item.kind === 'crypto' ? `${displayName(item)} / USDT` : item.symbol;
  kindEl.textContent = item.kind === 'crypto' ? '加密现货' : '美股';
  kindEl.className = `kind-badge ${item.kind === 'crypto' ? 'crypto' : 'equity'}`;

  const prefTf = ['1h', '15m', '4h', '1d'].find((tf) => rec?.tfs?.[tf]?.status === 'ok');
  if (prefTf) {
    const r = rec.tfs[prefTf].result;
    const b = r.lastBar;
    metaEl.textContent = `最新收盘 ${fmtPrice(b.c)} · ${TF_LABELS[prefTf]}K ${fmtTime(b.t)}（本地时间）${item.kind === 'equity' ? ' · 缓存数据' : ''}`;
  } else {
    metaEl.textContent = '';
  }

  let html = `<thead><tr><th class="fcol">因子</th>${TF_IDS.map((tf) => `<th class="tfcol">${TF_LABELS[tf]}</th>`).join('')}</tr></thead><tbody>`;
  for (const g of GROUPS) {
    const collapsed = state.collapsed.has(g.id);
    html += `<tr class="grow"><td class="gname-cell"><button type="button" class="gname" data-toggle-group="${g.id}" aria-expanded="${!collapsed}"><span class="caret${collapsed ? ' closed' : ''}">▾</span><i class="cat-dot" style="--cat:${g.color}"></i><span>${g.name}</span><span class="gcount">${g.factors.length}</span></button></td>`;
    for (const tf of TF_IDS) html += groupCellHtml(g, tf, rec);
    html += '</tr>';
    if (collapsed) continue;
    for (const f of g.factors) {
      html += `<tr class="frow"><td class="fname"><button type="button" class="fname-btn" data-factor="${f.id}"><i class="cat-dot" style="--cat:${g.color}"></i><span>${esc(f.name)}</span><span class="finfo" aria-hidden="true">i</span></button></td>`;
      for (const tf of TF_IDS) html += cellHtml(f, tf, rec);
      html += '</tr>';
    }
  }
  html += '</tbody><tfoot><tr class="sumrow"><td class="sum-label"><span>综合多头概率</span><small>1 / (1 + e<sup>−3S</sup>)</small></td>';
  for (const tf of TF_IDS) html += probCellHtml(tf, rec);
  html += '</tr></tfoot>';
  tableEl.innerHTML = html;
}

function renderUpdatedAt() {
  let latest = 0;
  for (const rec of Object.values(state.data)) {
    for (const st of Object.values(rec.tfs || {})) {
      if (st.status === 'ok' && st.at > latest) latest = st.at;
    }
  }
  $('updated-at').textContent = latest ? `更新于 ${fmtClock(latest)}` : '加载中…';
}

function renderModal() {
  const modal = $('modal');
  if (!state.modalFactor) {
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    return;
  }
  const f = FACTOR_BY_ID[state.modalFactor];
  if (!f) { modal.hidden = true; return; }
  const g = GROUP_BY_ID[f.group];
  const symbol = state.selected;
  const rec = state.data[symbol];

  const rows = TF_IDS.map((tf) => {
    const st = rec?.tfs?.[tf];
    const r = st?.status === 'ok' ? st.result?.results?.[f.id] : null;
    if (r && r.signal != null) {
      const s = r.signal;
      const cls = s > 0.04 ? 'long' : s < -0.04 ? 'short' : 'flat';
      const hitTxt = r.hit
        ? `${(r.hit.rate * 100).toFixed(1)}% <span class="dim">(${r.hit.hit}/${r.hit.total})</span>`
        : '<span class="dim">样本不足</span>';
      return `<tr><td>${TF_LABELS[tf]}</td><td><span class="sig-pill ${cls}">${s >= 0 ? '+' : '−'}${Math.abs(s).toFixed(2)}</span></td><td class="mono">${esc(fmtRaw(f, r.raw))}</td><td class="mono">${hitTxt}</td></tr>`;
    }
    if (st?.status === 'error') return `<tr><td>${TF_LABELS[tf]}</td><td colspan="3" class="dim">${esc(st.error)}</td></tr>`;
    return `<tr><td>${TF_LABELS[tf]}</td><td colspan="3" class="dim">加载中…</td></tr>`;
  }).join('');

  $('modal-body').innerHTML = `
    <div class="modal-head">
      <span class="cat-chip" style="--cat:${g.color}">${g.name}</span>
      <h3 id="modal-title">${esc(f.name)}</h3>
    </div>
    <p class="modal-desc">${esc(f.desc)}</p>
    <div class="modal-ref"><span>文献</span>${esc(f.ref)}</div>
    <div class="modal-table-head"><span>${esc(symbol || '')} · 各周期当前读数</span><span class="dim">命中率 = 信号方向与未来 N 根 K 线方向一致的比例</span></div>
    <table class="detail-table">
      <thead><tr><th>周期</th><th>当前信号</th><th>${esc(f.rawLabel)}</th><th>样本命中率</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="modal-note">命中率为历史样本内统计，不代表未来表现；不同周期的前瞻根数与样本长度不同，横向比较仅供参考。</p>`;
  modal.hidden = false;
  document.body.classList.add('modal-open');
}

// ───────────────────────────── 交互 ─────────────────────────────

function refreshAll() {
  const jobs = state.watchlist.map((it) => ensure(it.symbol, ['1d'], { force: true }));
  if (state.selected) jobs.push(ensure(state.selected, TF_IDS, { force: true }));
  return Promise.all(jobs);
}

function removeSymbol(symbol) {
  state.watchlist = state.watchlist.filter((x) => x.symbol !== symbol);
  delete state.data[symbol];
  saveWatchlist();
  if (state.selected === symbol) {
    state.selected = state.watchlist[0]?.symbol || null;
    if (state.selected) ensure(state.selected, TF_IDS);
  }
  scheduleRender();
}

function autoDetectKind() {
  const v = $('add-input').value.trim().toUpperCase();
  if (!v) return;
  const sel = $('add-kind');
  if (v.endsWith('USDT')) sel.value = 'crypto';
  else if (EQUITY_UNIVERSE.includes(v)) sel.value = 'equity';
}

function onAddSubmit(e) {
  e.preventDefault();
  const input = $('add-input');
  const raw = input.value.trim().toUpperCase();
  if (!raw) return;
  if (!/^[A-Z0-9][A-Z0-9.\-]{0,11}$/.test(raw)) {
    toast('代码格式不正确，例如 PEPE、SOL、AAPL');
    return;
  }
  const kind = $('add-kind').value === 'equity' ? 'equity' : 'crypto';
  const symbol = kind === 'crypto' && !raw.endsWith('USDT') ? `${raw}USDT` : raw;
  input.value = '';
  if (state.watchlist.some((x) => x.symbol === symbol)) {
    toast('已在自选中');
    selectSymbol(symbol);
    return;
  }
  state.watchlist.unshift({ symbol, kind });
  saveWatchlist();
  if (state.filter !== 'all' && state.filter !== kind) state.filter = 'all';
  ensure(symbol, ['1d']);
  selectSymbol(symbol);
}

function bindEvents() {
  $('refresh-btn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.classList.contains('spinning')) return;
    btn.classList.add('spinning');
    try {
      await refreshAll();
      toast('已刷新');
    } finally {
      btn.classList.remove('spinning');
    }
  });

  $('filter-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    state.filter = btn.dataset.filter;
    scheduleRender();
  });

  $('watchlist').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      removeSymbol(del.dataset.del);
      return;
    }
    const chip = e.target.closest('[data-symbol]');
    if (chip) selectSymbol(chip.dataset.symbol);
  });

  $('add-form').addEventListener('submit', onAddSubmit);
  $('add-input').addEventListener('input', autoDetectKind);

  $('overview').addEventListener('click', (e) => {
    const card = e.target.closest('[data-symbol]');
    if (!card) return;
    selectSymbol(card.dataset.symbol);
    document.querySelector('.matrix-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  $('matrix').addEventListener('click', (e) => {
    const tg = e.target.closest('[data-toggle-group]');
    if (tg) {
      const id = tg.dataset.toggleGroup;
      if (state.collapsed.has(id)) state.collapsed.delete(id);
      else state.collapsed.add(id);
      scheduleRender();
      return;
    }
    const fb = e.target.closest('[data-factor]');
    if (fb) {
      state.modalFactor = fb.dataset.factor;
      scheduleRender();
    }
  });

  $('modal').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) {
      state.modalFactor = null;
      scheduleRender();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.modalFactor) {
      state.modalFactor = null;
      scheduleRender();
      return;
    }
    if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.matches('[data-symbol]')) {
      e.preventDefault();
      selectSymbol(e.target.dataset.symbol);
    }
  });
}

// ───────────────────────────── 启动 ─────────────────────────────

function init() {
  bindEvents();
  scheduleRender();

  // 总览：每个自选先拉日线
  for (const item of state.watchlist) ensure(item.symbol, ['1d']);
  // 当前选中：完整四周期
  if (state.selected) ensure(state.selected, TF_IDS);

  // 定时轮询（遵守各周期 TTL，实际请求频率由 TTL 决定）
  setInterval(() => {
    for (const item of state.watchlist) ensure(item.symbol, ['1d']);
    if (state.selected) ensure(state.selected, TF_IDS);
  }, 45000);
}

init();
