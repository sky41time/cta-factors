#!/usr/bin/env node
// 预取美股行情缓存：GitHub Actions 定时运行（或本地 `npm run fetch-equities`）
// 输出：data/equities/<SYMBOL>.json（每个标的含 15m / 1h / 4h / 1d 四个周期的 K 线）
//
// 说明：Yahoo Finance 不提供浏览器跨域头，因此美股数据由本脚本在构建侧预取为静态 JSON，
// 前端只读静态文件；加密货币行情不经过本脚本，由浏览器运行时直连交易所公开接口。

import { mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EQUITY_UNIVERSE } from '../src/universe.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'data', 'equities');
const symbols = process.env.ONLY
  ? process.env.ONLY.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  : EQUITY_UNIVERSE;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round4 = (x) => Math.round(x * 10000) / 10000;

async function fetchYahoo(symbol, interval, range, timeoutMs = 15000) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}&includePrePost=false&events=div%2Csplit`;
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (json?.chart?.error) throw new Error(json.chart.error.description || 'yahoo error');
  const r = json?.chart?.result?.[0];
  const ts = r?.timestamp;
  const q = r?.indicators?.quote?.[0];
  if (!Array.isArray(ts) || !q) throw new Error('empty response');
  const bars = [];
  let prevT = 0;
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i];
    const h = q.high?.[i];
    const l = q.low?.[i];
    const c = q.close?.[i];
    const v = q.volume?.[i];
    if (![o, h, l, c].every((x) => typeof x === 'number' && Number.isFinite(x))) continue;
    const t = ts[i] * 1000;
    if (t <= prevT) continue; // 去重并保持升序
    prevT = t;
    bars.push([t, round4(o), round4(h), round4(l), round4(c), Math.round(typeof v === 'number' && Number.isFinite(v) ? Math.max(v, 0) : 0)]);
  }
  return bars;
}

const etFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const etDate = (ms) => etFmt.format(new Date(ms));

/**
 * 把小时线按「纽约交易日 + 每 size 根」合成为更长周期（如 1h → 4h）。
 * 不跨交易日合并；每个交易日重新开始计数（常规时段 6~7 根，合成 2 组左右）。
 */
function aggregate(bars, size) {
  const out = [];
  let cur = null;
  let curDay = null;
  let count = 0;
  for (const b of bars) {
    const day = etDate(b[0]);
    if (day !== curDay) {
      if (cur) out.push(cur);
      cur = null;
      curDay = day;
      count = 0;
    }
    if (count % size === 0) {
      if (cur) out.push(cur);
      cur = [...b];
    } else {
      cur[2] = Math.max(cur[2], b[2]);
      cur[3] = Math.min(cur[3], b[3]);
      cur[4] = b[4];
      cur[5] += b[5];
    }
    count++;
  }
  if (cur) out.push(cur);
  return out;
}

async function processSymbol(symbol) {
  const safe = async (interval, range) => {
    try {
      return await fetchYahoo(symbol, interval, range);
    } catch (err) {
      console.warn(`  [warn] ${symbol} ${interval}: ${err.message}`);
      return null;
    }
  };
  const [m15, h1, d1] = await Promise.all([
    safe('15m', '1mo'),
    safe('1h', '1y'),
    safe('1d', '2y'),
  ]);

  const timeframes = {};
  if (m15 && m15.length >= 100) timeframes['15m'] = { bars: m15 };
  if (h1 && h1.length >= 100) {
    timeframes['1h'] = { bars: h1 };
    const h4 = aggregate(h1, 4);
    if (h4.length >= 60) timeframes['4h'] = { bars: h4 };
  }
  if (d1 && d1.length >= 260) timeframes['1d'] = { bars: d1 };

  const tfs = Object.keys(timeframes);
  if (!tfs.length) throw new Error('无可用数据');
  return { symbol, updatedAt: new Date().toISOString(), source: 'yahoo', timeframes };
}

async function rebuildIndex() {
  const files = (await readdir(OUT_DIR)).filter((f) => f.endsWith('.json') && f !== 'index.json');
  const entries = [];
  for (const f of files.sort()) {
    try {
      const d = JSON.parse(await readFile(path.join(OUT_DIR, f), 'utf8'));
      entries.push({ symbol: d.symbol, updatedAt: d.updatedAt, timeframes: Object.keys(d.timeframes || {}) });
    } catch { /* 跳过损坏文件 */ }
  }
  const index = { updatedAt: new Date().toISOString(), symbols: entries };
  await writeFile(path.join(OUT_DIR, 'index.json'), JSON.stringify(index, null, 2));
  return entries.length;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  let ok = 0;
  const failed = [];
  for (const symbol of symbols) {
    try {
      const data = await processSymbol(symbol);
      await writeFile(path.join(OUT_DIR, `${symbol}.json`), JSON.stringify(data));
      const desc = Object.entries(data.timeframes).map(([k, v]) => `${k}=${v.bars.length}`).join(' ');
      console.log(`[ok] ${symbol}: ${desc}`);
      ok++;
    } catch (err) {
      failed.push(symbol);
      console.error(`[fail] ${symbol}: ${err.message}`);
    }
    await sleep(400); // 温和请求
  }
  const total = await rebuildIndex();
  console.log(`done: ok=${ok} failed=${failed.length}${failed.length ? ` (${failed.join(',')})` : ''} indexed=${total}`);
  if (ok === 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
