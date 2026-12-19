import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clamp, sma, ema, rsi, macd, atr, adx, stoch, cci, bollinger, obv, mfi, cmf,
  supertrend, rollingZ, linregSlope, roc, realizedVol, smaNullable,
} from '../src/indicators.js';
import { analyze, computeComposite, hitRate, FACTORS, GROUPS, FACTOR_BY_ID, fmtRaw } from '../src/factors.js';

/** 确定性伪随机数（LCG），保证测试可复现 */
function lcg(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 生成合成 K 线：drift 为每根的对数漂移，vol 为波动，noise 为噪声强度 */
function makeBars(n, { drift = 0, vol = 0.01, seed = 7, start = 100 } = {}) {
  const rnd = lcg(seed);
  const bars = [];
  let price = start;
  let t = Date.UTC(2026, 0, 1);
  for (let i = 0; i < n; i++) {
    const shock = (rnd() - 0.5) * 2 * vol;
    const open = price;
    const close = Math.max(0.01, price * Math.exp(drift * (1 + (rnd() - 0.5) * 0.4) + shock));
    const high = Math.max(open, close) * (1 + rnd() * vol);
    const low = Math.min(open, close) * (1 - rnd() * vol);
    const volume = 1000 + Math.round(rnd() * 5000);
    bars.push({ t, o: open, h: high, l: low, c: close, v: volume });
    price = close;
    t += 3600_000;
  }
  return bars;
}

test('sma / ema 基础数值', () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(ema([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(smaNullable([1, null, 3, 4, 5], 2), [null, null, null, 3.5, 4.5]);
});

test('rsi 有界，单边上涨为 100', () => {
  const up = Array.from({ length: 40 }, (_, i) => 100 + i);
  const r = rsi(up, 14);
  assert.equal(r[13], null);
  assert.equal(r[14], 100);
  const bars = makeBars(200);
  const rr = rsi(bars.map((b) => b.c), 14);
  for (const v of rr.slice(14)) {
    assert.ok(v != null && v >= 0 && v <= 100, `rsi 越界: ${v}`);
  }
});

test('macd / atr / adx / stoch / cci / bollinger 预热与取值', () => {
  const bars = makeBars(260);
  const closes = bars.map((b) => b.c);
  const highs = bars.map((b) => b.h);
  const lows = bars.map((b) => b.l);
  const vols = bars.map((b) => b.v);

  const m = macd(closes);
  assert.equal(m.hist[31] == null, true, 'MACD 柱在 33 根之前应为预热期');
  assert.ok(m.hist[40] != null && Number.isFinite(m.hist.at(-1)));

  const a = atr(highs, lows, closes, 14);
  assert.equal(a[13], null);
  assert.ok(a[14] > 0);
  assert.ok(a.at(-1) > 0);

  const d = adx(highs, lows, closes, 14);
  assert.equal(d.adx[13], null);
  assert.ok(d.adx.at(-1) > 0 && d.adx.at(-1) <= 100);
  assert.ok(d.pdi.at(-1) >= 0 && d.mdi.at(-1) >= 0);

  const st = stoch(highs, lows, closes, 14, 3);
  assert.ok(st.k.at(-1) >= 0 && st.k.at(-1) <= 100);

  const c = cci(highs, lows, closes, 20);
  assert.equal(c[18], null);
  assert.ok(Number.isFinite(c.at(-1)));

  const bb = bollinger(closes, 20, 2);
  assert.ok(bb.pctB.at(-1) != null && bb.upper.at(-1) > bb.lower.at(-1));
});

test('obv / mfi / cmf / supertrend / rollingZ / linregSlope', () => {
  const bars = makeBars(260);
  const closes = bars.map((b) => b.c);
  const highs = bars.map((b) => b.h);
  const lows = bars.map((b) => b.l);
  const vols = bars.map((b) => b.v);

  const o = obv(closes, vols);
  assert.equal(o[0], 0);
  assert.ok(Number.isFinite(o.at(-1)));

  const mf = mfi(highs, lows, closes, vols, 14);
  assert.ok(mf.at(-1) >= 0 && mf.at(-1) <= 100);

  const cm = cmf(highs, lows, closes, vols, 20);
  assert.ok(cm.at(-1) >= -1 && cm.at(-1) <= 1);

  const st = supertrend(highs, lows, closes, 10, 3);
  assert.ok(st.dir.at(-1) === 1 || st.dir.at(-1) === -1);
  assert.ok(st.since.at(-1) >= 0);

  const z = rollingZ(closes, 20);
  assert.equal(z[18], null);
  assert.ok(Number.isFinite(z.at(-1)));

  assert.equal(linregSlope([1, 2, 3, 4, 5], 5).at(-1), 1);

  const r = roc(closes, 10);
  assert.equal(r[9], null);
  assert.ok(Math.abs(r[10] - (closes[10] / closes[0] - 1)) < 1e-12);

  const sigma = realizedVol(closes, 20);
  assert.equal(sigma[19], null);
  assert.ok(sigma.at(-1) > 0);
});

test('单边上涨行情：趋势类信号为正，综合概率 > 50%', () => {
  const bars = makeBars(400, { drift: 0.004, vol: 0.004, seed: 11 });
  const out = analyze(bars, '1d');
  const trendVals = GROUPS.find((g) => g.id === 'trend').factors.map((f) => out.results[f.id].signal);
  for (const v of trendVals) assert.ok(v != null && v > 0, `趋势因子应为正: ${v}`);
  assert.ok(out.composite.prob > 0.6, `上涨行情的综合概率应显著偏多: ${out.composite.prob}`);
  assert.ok(out.composite.score > 0);
});

test('单边下跌行情：趋势类信号为负，综合概率 < 50%', () => {
  const bars = makeBars(400, { drift: -0.004, vol: 0.004, seed: 13 });
  const out = analyze(bars, '1d');
  const trendVals = GROUPS.find((g) => g.id === 'trend').factors.map((f) => out.results[f.id].signal);
  // MACD 柱可能因短期噪声翻正，因此要求趋势类整体显著为负且 6 个中至少 5 个为负
  assert.ok(trendVals.filter((v) => v != null && v < 0).length >= 5, `趋势因子应绝大多数为负: ${trendVals}`);
  assert.ok(trendVals.reduce((a, b) => a + b, 0) / trendVals.length < -0.5);
  assert.ok(out.composite.prob < 0.4, `下跌行情的综合概率应显著偏空: ${out.composite.prob}`);
});

test('全部 19 个因子在 500 根样本上均有有效信号与命中率', () => {
  const bars = makeBars(500, { drift: 0.0005, vol: 0.012, seed: 21 });
  const out = analyze(bars, '1h');
  assert.equal(FACTORS.length, 19);
  assert.equal(GROUPS.length, 5);
  for (const f of FACTORS) {
    const r = out.results[f.id];
    assert.ok(r, `缺少因子结果 ${f.id}`);
    assert.ok(r.signal != null && Number.isFinite(r.signal), `因子 ${f.id} 信号无效`);
    assert.ok(r.signal >= -1 && r.signal <= 1, `因子 ${f.id} 信号越界: ${r.signal}`);
    assert.ok(r.raw != null && Number.isFinite(r.raw), `因子 ${f.id} 原始读数无效`);
    assert.ok(r.hit && r.hit.total >= 10 && r.hit.rate >= 0 && r.hit.rate <= 1, `因子 ${f.id} 命中率无效`);
    assert.ok(f.desc && f.ref && f.rawLabel);
    assert.ok(typeof fmtRaw(f, r.raw) === 'string');
  }
  assert.ok(out.composite && out.composite.prob > 0 && out.composite.prob < 1);
});

test('综合概率：类内等权 → 大类等权 → 分散乘数 → sigmoid', () => {
  // 所有因子信号为 +1 → raw=1 → score=1（封顶）→ prob = sigmoid(3) ≈ 0.9526
  const allLong = Object.fromEntries(FACTORS.map((f) => [f.id, { signal: 1 }]));
  const c1 = computeComposite(allLong);
  assert.equal(c1.raw, 1);
  assert.equal(c1.score, 1);
  assert.ok(Math.abs(c1.prob - 1 / (1 + Math.exp(-3))) < 1e-9);
  assert.ok(c1.nValid === 19);
  assert.ok(Math.abs(c1.mult - Math.min(2.5, Math.sqrt(19 / (1 + 18 * 0.35)))) < 1e-12);

  // 全部为 0 → 0.5
  const allFlat = Object.fromEntries(FACTORS.map((f) => [f.id, { signal: 0 }]));
  const c2 = computeComposite(allFlat);
  assert.equal(c2.prob, 0.5);
  assert.equal(c2.score, 0);

  // 仅趋势组为 +1，其余为 -1：raw = (1 - 1 - 1 - 1 - 1) / 5 = -0.6
  const mixed = {};
  for (const f of FACTORS) mixed[f.id] = { signal: f.group === 'trend' ? 1 : -1 };
  const c3 = computeComposite(mixed);
  assert.ok(Math.abs(c3.raw - (-0.6)) < 1e-12);
  assert.ok(c3.prob < 0.5);

  // 预热期（全 null）→ null
  assert.equal(computeComposite(Object.fromEntries(FACTORS.map((f) => [f.id, { signal: null }]))), null);
});

test('hitRate：方向一致才计命中，样本不足返回 null', () => {
  const closes = [1, 2, 3, 2, 1, 2, 3, 4, 5, 4, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  const signals = closes.map(() => 1);
  const h = hitRate(signals, closes, 1);
  assert.ok(h && h.total === 23 && h.rate > 0.5);
  assert.equal(hitRate([1, 1, null], [1, 2, 3], 1), null);
});

test('clamp 与因子元数据完整性', () => {
  assert.equal(clamp(2), 1);
  assert.equal(clamp(-2), -1);
  assert.equal(clamp(0.3), 0.3);
  const ids = new Set(FACTORS.map((f) => f.id));
  assert.equal(ids.size, FACTORS.length, '因子 id 必须唯一');
  for (const g of GROUPS) assert.ok(g.factors.length >= 1, `分组 ${g.id} 不能为空`);
  assert.ok(FACTOR_BY_ID.sma_20_50);
  assert.equal(FACTORS.filter((f) => f.group === 'trend').length, 6);
  assert.equal(FACTORS.filter((f) => f.group === 'momentum').length, 6);
  assert.equal(FACTORS.filter((f) => f.group === 'meanrev').length, 3);
  assert.equal(FACTORS.filter((f) => f.group === 'volatility').length, 1);
  assert.equal(FACTORS.filter((f) => f.group === 'volume').length, 3);
});
