// 因子定义：19 个因子 · 5 大类
// 每个因子把行情上下文映射为 [-1, 1] 的信号序列（-1 空 / +1 多），以及用于展示的原始读数。

import {
  clamp,
  mean,
  sma,
  ema,
  rsi,
  macd,
  atr,
  adx,
  stoch,
  cci,
  bollinger,
  obv,
  mfi,
  cmf,
  supertrend,
  rollingZ,
  linregSlope,
  roc,
  realizedVol,
} from './indicators.js';

/** 命中率的前瞻 bar 数（按周期） */
export const HORIZON = { '15m': 16, '1h': 8, '4h': 6, '1d': 5 };

export const GROUP_DEFS = [
  { id: 'trend', name: '趋势', color: '#38bdf8', desc: '均线排列、趋势强度与通道方向' },
  { id: 'momentum', name: '动量', color: '#a78bfa', desc: '收益率动量与摆动指标' },
  { id: 'meanrev', name: '均值回归', color: '#fbbf24', desc: '超买超卖与价格偏离' },
  { id: 'volatility', name: '波动', color: '#f472b6', desc: '波动通道与突破' },
  { id: 'volume', name: '量能', color: '#2dd4bf', desc: '量价配合与资金流向' },
];

/** 把逐 bar 的回调收集为 { signals, raw } 两个等长数组 */
function build(n, fn) {
  const signals = new Array(n).fill(null);
  const raw = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const v = fn(i);
    if (v != null && Number.isFinite(v.sig)) {
      signals[i] = v.sig;
      raw[i] = Number.isFinite(v.raw) ? v.raw : null;
    }
  }
  return { signals, raw };
}

/** 每个周期只构建一次共享的指标上下文 */
export function buildContext(bars) {
  const n = bars.length;
  const closes = bars.map((b) => b.c);
  const highs = bars.map((b) => b.h);
  const lows = bars.map((b) => b.l);
  const vols = bars.map((b) => b.v);

  const sigma = realizedVol(closes, 20);
  const sma5 = sma(closes, 5);
  const sma20 = sma(closes, 20);
  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);
  const ema20 = ema(closes, 20);
  const m = macd(closes, 12, 26, 9);
  const dmi = adx(highs, lows, closes, 14);
  const st = stoch(highs, lows, closes, 14, 3);
  const cci20 = cci(highs, lows, closes, 20);
  const bb = bollinger(closes, 20, 2);
  const rsi14 = rsi(closes, 14);
  const rsi2 = rsi(closes, 2);
  const obvLine = obv(closes, vols);
  const mfi14 = mfi(highs, lows, closes, vols, 14);
  const cmf20 = cmf(highs, lows, closes, vols, 20);
  const atr14 = atr(highs, lows, closes, 14);
  const stLine = supertrend(highs, lows, closes, 10, 3);
  const roc10 = roc(closes, 10);
  const roc20 = roc(closes, 20);
  const roc60 = roc(closes, 60);
  const z20 = rollingZ(closes, 20);
  const volSma20 = sma(vols, 20);
  const obvSlope = linregSlope(obvLine, 20);

  return {
    n, bars, closes, highs, lows, vols,
    sigma, sma5, sma20, sma50, sma200, ema20,
    macd: m, dmi, stoch: st, cci20, bb, rsi14, rsi2,
    obvLine, mfi14, cmf20, atr14, stLine, roc10, roc20, roc60, z20, volSma20, obvSlope,
    rocZ: { 10: rollingZ(roc10, 60), 20: rollingZ(roc20, 60), 60: rollingZ(roc60, 60) },
  };
}

export const FACTORS = [
  // ───────────────────────── 趋势 Trend ─────────────────────────
  {
    id: 'sma_20_50', name: 'SMA 20/50', group: 'trend', unit: 'pct', rawLabel: 'SMA20 / SMA50 − 1',
    desc: '快速均线相对慢速均线的偏离度：(SMA20 / SMA50 − 1) ÷ (3 × 20 根已实现波动)，截断到 ±1。快线位于慢线上方为多。',
    ref: 'Brock, Lakonishok & LeBaron (1992), Simple Technical Trading Rules and the Stochastic Properties of Stock Returns.',
    compute(ctx) {
      const { n, sma20, sma50, sigma } = ctx;
      return build(n, (i) => {
        const a = sma20[i], b = sma50[i], s = sigma[i];
        if (a == null || b == null || !s) return null;
        const raw = a / b - 1;
        return { raw, sig: clamp(raw / (3 * s)) };
      });
    },
  },
  {
    id: 'sma_50_200', name: 'SMA 50/200', group: 'trend', unit: 'pct', rawLabel: 'SMA50 / SMA200 − 1',
    desc: '黄金交叉 / 死亡交叉：SMA50 相对 SMA200 的偏离，按 3 倍已实现波动归一后截断。中期均线在长期均线上方为多。',
    ref: 'Faber (2007), A Quantitative Approach to Tactical Asset Allocation.（10 个月 / 200 日均线规则）',
    compute(ctx) {
      const { n, sma50, sma200, sigma } = ctx;
      return build(n, (i) => {
        const a = sma50[i], b = sma200[i], s = sigma[i];
        if (a == null || b == null || !s) return null;
        const raw = a / b - 1;
        return { raw, sig: clamp(raw / (3 * s)) };
      });
    },
  },
  {
    id: 'ema_slope', name: 'EMA 斜率', group: 'trend', unit: 'pct', rawLabel: '(EMA20ₜ − EMA20ₜ₋₅) / 收盘价',
    desc: 'EMA20 最近 5 根 K 线的斜率，除以收盘价后按 2.5 倍已实现波动归一。斜率为正（均线上行）为多。',
    ref: 'Zakamulin (2014), The Profitability of Technical Trading Strategies: A Survey.',
    compute(ctx) {
      const { n, ema20, closes, sigma } = ctx;
      return build(n, (i) => {
        const a = ema20[i], b = i >= 5 ? ema20[i - 5] : null, s = sigma[i];
        if (a == null || b == null || !s || !closes[i]) return null;
        const raw = (a - b) / closes[i];
        return { raw, sig: clamp(raw / (2.5 * s)) };
      });
    },
  },
  {
    id: 'macd', name: 'MACD', group: 'trend', unit: 'pct', rawLabel: 'MACD 柱状值 / 收盘价',
    desc: 'MACD(12, 26, 9) 的柱状值（DIF − DEA）除以收盘价，再按 2 倍已实现波动归一。柱值为正（动能向上）为多。',
    ref: 'Appel (1979), The Moving Average Convergence-Divergence Trading Method.',
    compute(ctx) {
      const { n, macd: m, closes, sigma } = ctx;
      return build(n, (i) => {
        const h = m.hist[i], c = closes[i], s = sigma[i];
        if (h == null || !c || !s) return null;
        const raw = h / c;
        return { raw, sig: clamp(raw / (2 * s)) };
      });
    },
  },
  {
    id: 'adx_dmi', name: 'ADX/DMI', group: 'trend', unit: 'num2', rawLabel: 'DI+ − DI−（百分点）',
    desc: '方向：DI+ 与 DI− 的相对强弱 (DI+ − DI−) / (DI+ + DI−)；强度：ADX / 25 封顶到 1 作为权重。趋势越明确、方向越强，信号越接近 ±1。',
    ref: 'Wilder (1978), New Concepts in Technical Trading Systems.',
    compute(ctx) {
      const { n, dmi } = ctx;
      return build(n, (i) => {
        const p = dmi.pdi[i], mi = dmi.mdi[i], a = dmi.adx[i];
        if (p == null || mi == null || a == null || p + mi === 0) return null;
        const raw = p - mi;
        const weight = clamp(a / 25, 0, 1);
        return { raw, sig: clamp(((p - mi) / (p + mi)) * weight) };
      });
    },
  },
  {
    id: 'supertrend', name: '超级趋势', group: 'trend', unit: 'num2', rawLabel: '方向（+1 / −1）',
    desc: 'Supertrend(10, 3) 的趋势方向（±1），并按距上次翻转的 K 线数衰减强度：翻转时 1，35 根后衰减到 0.3。',
    ref: 'Olivier Seban (2010s), Supertrend 指标（ATR 追踪止损的常见变体）。',
    compute(ctx) {
      const { n, stLine } = ctx;
      return build(n, (i) => {
        const dir = stLine.dir[i];
        const since = stLine.since[i];
        if (dir == null || since == null) return null;
        return { raw: dir, sig: clamp(dir * clamp(1 - since / 50, 0.3, 1)) };
      });
    },
  },

  // ──────────────────────── 动量 Momentum ────────────────────────
  {
    id: 'roc10', name: 'ROC 10', group: 'momentum', unit: 'pct', rawLabel: '10 根收益率',
    desc: '10 根 K 线收益率，对自身近 60 根做时间序列 Z-Score 后除以 2 并截断。近期涨幅显著为正则看多。',
    ref: 'Jegadeesh & Titman (1993), Returns to Buying Winners and Selling Losers.',
    compute(ctx) {
      const { n, roc10, rocZ } = ctx;
      return build(n, (i) => {
        const r = roc10[i], z = rocZ[10][i];
        if (r == null || z == null) return null;
        return { raw: r, sig: clamp(z / 2) };
      });
    },
  },
  {
    id: 'roc20', name: 'ROC 20', group: 'momentum', unit: 'pct', rawLabel: '20 根收益率',
    desc: '20 根 K 线收益率，对自身近 60 根做 Z-Score 后除以 2 并截断。',
    ref: 'Jegadeesh & Titman (1993), Returns to Buying Winners and Selling Losers.',
    compute(ctx) {
      const { n, roc20, rocZ } = ctx;
      return build(n, (i) => {
        const r = roc20[i], z = rocZ[20][i];
        if (r == null || z == null) return null;
        return { raw: r, sig: clamp(z / 2) };
      });
    },
  },
  {
    id: 'roc60', name: 'ROC 60', group: 'momentum', unit: 'pct', rawLabel: '60 根收益率',
    desc: '60 根 K 线收益率，对自身近 60 根做 Z-Score 后除以 2 并截断。',
    ref: 'Jegadeesh & Titman (1993), Returns to Buying Winners and Selling Losers.',
    compute(ctx) {
      const { n, roc60, rocZ } = ctx;
      return build(n, (i) => {
        const r = roc60[i], z = rocZ[60][i];
        if (r == null || z == null) return null;
        return { raw: r, sig: clamp(z / 2) };
      });
    },
  },
  {
    id: 'rsi14', name: 'RSI 14', group: 'momentum', unit: 'num2', rawLabel: 'RSI(14)',
    desc: 'RSI(14) 相对 50 的偏离：(RSI − 50) ÷ 30，截断到 ±1。50 以上为多、以下为空，80 / 20 视为饱和。',
    ref: 'Wilder (1978), New Concepts in Technical Trading Systems.',
    compute(ctx) {
      const { n, rsi14 } = ctx;
      return build(n, (i) => {
        const v = rsi14[i];
        if (v == null) return null;
        return { raw: v, sig: clamp((v - 50) / 30) };
      });
    },
  },
  {
    id: 'stoch', name: '随机指标', group: 'momentum', unit: 'num2', rawLabel: 'Stochastic %K(14, 3)',
    desc: '慢速随机指标 %K：(K − 50) ÷ 40，截断到 ±1。K 位于 50 上方为多。',
    ref: 'Lane (1950s), Stochastic Oscillator.',
    compute(ctx) {
      const { n, stoch: st } = ctx;
      return build(n, (i) => {
        const v = st.k[i];
        if (v == null) return null;
        return { raw: v, sig: clamp((v - 50) / 40) };
      });
    },
  },
  {
    id: 'cci20', name: 'CCI 20', group: 'momentum', unit: 'num2', rawLabel: 'CCI(20)',
    desc: '顺势指标 CCI(20) ÷ 200，截断到 ±1。',
    ref: 'Lambert (1980), Commodity Channel Index.',
    compute(ctx) {
      const { n, cci20 } = ctx;
      return build(n, (i) => {
        const v = cci20[i];
        if (v == null) return null;
        return { raw: v, sig: clamp(v / 200) };
      });
    },
  },

  // ────────────────────── 均值回归 Mean-Reversion ──────────────────────
  {
    id: 'boll_pctb', name: '布林 %B', group: 'meanrev', unit: 'num3', rawLabel: '%B(20, 2)',
    desc: '布林带 %B = (收盘 − 下轨) / (上轨 − 下轨)，取值 0~1。因子对其取反：−(2 × %B − 1)。价格触及上轨视为超买（看空），触及下轨视为超卖（看多）。',
    ref: 'Bollinger (2001), Bollinger on Bollinger Bands.',
    compute(ctx) {
      const { n, bb } = ctx;
      return build(n, (i) => {
        const b = bb.pctB[i];
        if (b == null) return null;
        return { raw: b, sig: clamp(-(2 * b - 1)) };
      });
    },
  },
  {
    id: 'zscore20', name: '价格 Z 分数', group: 'meanrev', unit: 'num2', rawLabel: 'Z-Score(20)',
    desc: '价格相对 20 根均线的 Z 分数，因子取反并除以 2：−z ÷ 2，截断到 ±1。偏离越高越看空，偏离越低越看多。',
    ref: 'Chan (2013), Algorithmic Trading: Winning Strategies and Their Rationale.',
    compute(ctx) {
      const { n, z20 } = ctx;
      return build(n, (i) => {
        const z = z20[i];
        if (z == null) return null;
        return { raw: z, sig: clamp(-z / 2) };
      });
    },
  },
  {
    id: 'rsi2', name: 'RSI(2)', group: 'meanrev', unit: 'num2', rawLabel: 'RSI(2)',
    desc: '2 周期 RSI 的极值反转：−(RSI(2) − 50) ÷ 40，截断到 ±1。RSI(2) 越低（超卖）越看多。',
    ref: 'Connors & Alvarez (2008), Short Term Trading Strategies That Work.',
    compute(ctx) {
      const { n, rsi2 } = ctx;
      return build(n, (i) => {
        const v = rsi2[i];
        if (v == null) return null;
        return { raw: v, sig: clamp(-(v - 50) / 40) };
      });
    },
  },

  // ────────────────────────── 波动 Volatility ──────────────────────────
  {
    id: 'atr_channel', name: 'ATR 通道', group: 'volatility', unit: 'num2', rawLabel: '(收盘 − SMA20) / ATR14',
    desc: '收盘价相对 SMA20 的偏离，以 ATR(14) 为单位度量：(收盘 − SMA20) ÷ (2 × ATR14)，截断到 ±1。向上突破通道看多，向下突破看空（波动突破跟随）。',
    ref: 'Keltner (1960) / Bollinger 通道思想的 ATR 波动率版本。',
    compute(ctx) {
      const { n, closes, sma20, atr14 } = ctx;
      return build(n, (i) => {
        const c = closes[i], ma = sma20[i], a = atr14[i];
        if (c == null || ma == null || !a) return null;
        const raw = (c - ma) / a;
        return { raw, sig: clamp(raw / 2) };
      });
    },
  },

  // ─────────────────────────── 量能 Volume ───────────────────────────
  {
    id: 'obv_slope', name: 'OBV 斜率', group: 'volume', unit: 'num2', rawLabel: 'OBV 20 根回归斜率 / 20 根均量',
    desc: '能量潮 OBV 最近 20 根的线性回归斜率，除以 20 根平均成交量后截断到 ±1。资金持续净流入为多。',
    ref: 'Granville (1963), New Key to Stock Market Profits.',
    compute(ctx) {
      const { n, obvSlope, volSma20 } = ctx;
      return build(n, (i) => {
        const sl = obvSlope[i], mv = volSma20[i];
        if (sl == null || !mv) return null;
        const raw = sl / mv;
        return { raw, sig: clamp(raw) };
      });
    },
  },
  {
    id: 'cmf20', name: '资金流量 CMF', group: 'volume', unit: 'num2', rawLabel: 'CMF(20)',
    desc: '蔡金资金流 CMF(20)：20 根资金流量与你成交量的比值，除以 0.3 后截断到 ±1。',
    ref: 'Chaikin, Chaikin Money Flow.',
    compute(ctx) {
      const { n, cmf20 } = ctx;
      return build(n, (i) => {
        const v = cmf20[i];
        if (v == null) return null;
        return { raw: v, sig: clamp(v / 0.3) };
      });
    },
  },
  {
    id: 'mfi14', name: 'MFI 14', group: 'volume', unit: 'num2', rawLabel: 'MFI(14)',
    desc: '资金流量指标 MFI(14)：(MFI − 50) ÷ 30，截断到 ±1。量价加权后的资金流向，50 以上为多。',
    ref: 'Lane (1989), Money Flow Index.',
    compute(ctx) {
      const { n, mfi14 } = ctx;
      return build(n, (i) => {
        const v = mfi14[i];
        if (v == null) return null;
        return { raw: v, sig: clamp((v - 50) / 30) };
      });
    },
  },
];

export const GROUPS = GROUP_DEFS.map((g) => ({
  ...g,
  factors: FACTORS.filter((f) => f.group === g.id),
}));

export const FACTOR_BY_ID = Object.fromEntries(FACTORS.map((f) => [f.id, f]));
export const GROUP_BY_ID = Object.fromEntries(GROUPS.map((g) => [g.id, g]));

/**
 * 样本内命中率：信号（|s| ≥ 0.1）方向与未来 horizon 根 K 线收益方向一致的比例。
 * 返回 null 表示样本不足。
 */
export function hitRate(signals, closes, horizon) {
  let hit = 0;
  let total = 0;
  for (let i = 0; i + horizon < closes.length; i++) {
    const s = signals[i];
    if (s == null || Math.abs(s) < 0.1) continue;
    const fwd = closes[i + horizon] - closes[i];
    if (fwd === 0) continue;
    total++;
    if (Math.sign(fwd) === Math.sign(s)) hit++;
  }
  if (total < 10) return null;
  return { hit, total, rate: hit / total };
}

/**
 * 综合概率：
 * 1) 类别内因子信号等权平均；
 * 2) 五大类等权汇总得 raw；
 * 3) 乘分散乘数 min(2.5, √(N / (1 + (N − 1) × 0.35))) 后封顶到 ±1 得 S；
 * 4) 多头概率 = 1 / (1 + e^(−3S))。
 */
export function computeComposite(results) {
  const cats = {};
  let sum = 0;
  let nCats = 0;
  let nValid = 0;
  for (const g of GROUPS) {
    const vals = [];
    for (const f of g.factors) {
      const s = results[f.id]?.signal;
      if (s != null && Number.isFinite(s)) vals.push(s);
    }
    if (!vals.length) continue;
    const avg = mean(vals);
    cats[g.id] = avg;
    sum += avg;
    nCats++;
    nValid += vals.length;
  }
  if (!nCats) return null;
  const raw = sum / nCats;
  const mult = Math.min(2.5, Math.sqrt(nValid / (1 + (nValid - 1) * 0.35)));
  const score = clamp(raw * mult);
  const prob = 1 / (1 + Math.exp(-3 * score));
  return { prob, score, raw, mult, cats, nValid };
}

/** 对一组 K 线运行全部因子，返回最新信号、原始读数、命中率与综合概率 */
export function analyze(bars, tfId) {
  if (!Array.isArray(bars) || bars.length < 60) throw new Error('样本不足（少于 60 根 K 线）');
  const ctx = buildContext(bars);
  const n = bars.length;
  const i = n - 1;
  const horizon = HORIZON[tfId] || 5;
  const results = {};
  for (const f of FACTORS) {
    const { signals, raw } = f.compute(ctx);
    results[f.id] = {
      signal: Number.isFinite(signals[i]) ? signals[i] : null,
      raw: Number.isFinite(raw[i]) ? raw[i] : null,
      hit: hitRate(signals, ctx.closes, horizon),
    };
  }
  return {
    results,
    composite: computeComposite(results),
    lastBar: bars[i],
    bars: n,
    horizon,
  };
}

/** 按因子单位格式化原始读数（负号使用排版减号 −） */
export function fmtRaw(factor, raw) {
  if (raw == null || !Number.isFinite(raw)) return '—';
  let out;
  if (factor.unit === 'pct') out = `${(raw * 100).toFixed(2)}%`;
  else if (factor.unit === 'num3') out = raw.toFixed(3);
  else out = raw.toFixed(2);
  return out.replace('-', '−');
}
