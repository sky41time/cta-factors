// 纯函数技术指标库
// 约定：输入为按时间升序排列的数组；输出与输入等长，预热期（数据不足）为 null。

export const clamp = (x, lo = -1, hi = 1) => (x < lo ? lo : x > hi ? hi : x);

export function mean(arr) {
  if (!arr.length) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}

/** 简单移动平均（输入须为有限数值） */
export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** 允许窗口内含 null 的简单移动平均（窗口内全部有效才输出） */
export function smaNullable(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v != null) { sum += v; valid++; }
    if (i >= n) {
      const old = values[i - n];
      if (old != null) { sum -= old; valid--; }
    }
    if (i >= n - 1 && valid === n) out[i] = sum / n;
  }
  return out;
}

/** 指数移动平均：以首个 n 长窗口的 SMA 作为种子 */
export function ema(values, n) {
  const out = new Array(values.length).fill(null);
  if (values.length < n) return out;
  const k = 2 / (n + 1);
  let seed = 0;
  for (let i = 0; i < n; i++) seed += values[i];
  let prev = seed / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** RSI（Wilder 平滑） */
export function rsi(closes, n) {
  const len = closes.length;
  const out = new Array(len).fill(null);
  if (len <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgG = gain / n;
  let avgL = loss / n;
  const toRsi = () => {
    if (avgG === 0 && avgL === 0) return 50;
    if (avgL === 0) return 100;
    const rs = avgG / avgL;
    return 100 - 100 / (1 + rs);
  };
  out[n] = toRsi();
  for (let i = n + 1; i < len; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (n - 1) + Math.max(d, 0)) / n;
    avgL = (avgL * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = toRsi();
  }
  return out;
}

/** MACD：返回 { line, signal, hist } */
export function macd(closes, fast = 12, slow = 26, signalLen = 9) {
  const len = closes.length;
  const ef = ema(closes, fast);
  const es = ema(closes, slow);
  const line = new Array(len).fill(null);
  for (let i = 0; i < len; i++) {
    if (ef[i] != null && es[i] != null) line[i] = ef[i] - es[i];
  }
  const start = line.findIndex((v) => v != null);
  const signal = new Array(len).fill(null);
  if (start >= 0) {
    const s = ema(line.slice(start), signalLen);
    for (let i = 0; i < s.length; i++) signal[start + i] = s[i];
  }
  const hist = new Array(len).fill(null);
  for (let i = 0; i < len; i++) {
    if (line[i] != null && signal[i] != null) hist[i] = line[i] - signal[i];
  }
  return { line, signal, hist };
}

export function trueRange(highs, lows, closes) {
  const len = closes.length;
  const tr = new Array(len).fill(null);
  if (!len) return tr;
  tr[0] = highs[0] - lows[0];
  for (let i = 1; i < len; i++) {
    tr[i] = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1]),
    );
  }
  return tr;
}

/** ATR（Wilder 平滑） */
export function atr(highs, lows, closes, n = 14) {
  const len = closes.length;
  const out = new Array(len).fill(null);
  if (len < n + 1) return out;
  const tr = trueRange(highs, lows, closes);
  let prev = 0;
  for (let i = 1; i <= n; i++) prev += tr[i];
  prev /= n;
  out[n] = prev;
  for (let i = n + 1; i < len; i++) {
    prev = (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

/** ADX / DMI（Wilder）：返回 { adx, pdi, mdi } */
export function adx(highs, lows, closes, n = 14) {
  const len = closes.length;
  const out = { adx: new Array(len).fill(null), pdi: new Array(len).fill(null), mdi: new Array(len).fill(null) };
  if (len < 2 * n + 1) return out;
  const tr = trueRange(highs, lows, closes);
  const pdm = new Array(len).fill(0);
  const mdm = new Array(len).fill(0);
  for (let i = 1; i < len; i++) {
    const up = highs[i] - highs[i - 1];
    const dn = lows[i - 1] - lows[i];
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }
  let sTR = 0;
  let sP = 0;
  let sM = 0;
  for (let i = 1; i <= n; i++) { sTR += tr[i]; sP += pdm[i]; sM += mdm[i]; }
  const dx = new Array(len).fill(null);
  const write = (i) => {
    const p = sTR ? (100 * sP) / sTR : 0;
    const m = sTR ? (100 * sM) / sTR : 0;
    out.pdi[i] = p;
    out.mdi[i] = m;
    dx[i] = p + m ? (100 * Math.abs(p - m)) / (p + m) : 0;
  };
  write(n);
  for (let i = n + 1; i < len; i++) {
    sTR = sTR - sTR / n + tr[i];
    sP = sP - sP / n + pdm[i];
    sM = sM - sM / n + mdm[i];
    write(i);
  }
  const first = 2 * n - 1;
  if (len <= first) return out;
  let a = 0;
  for (let i = n; i <= first; i++) a += dx[i];
  a /= n;
  out.adx[first] = a;
  for (let i = first + 1; i < len; i++) {
    a = (a * (n - 1) + dx[i]) / n;
    out.adx[i] = a;
  }
  return out;
}

/** 随机指标 Stochastic：返回 { k, d }（慢速 %K 与 %D） */
export function stoch(highs, lows, closes, kLen = 14, dLen = 3) {
  const len = closes.length;
  const fast = new Array(len).fill(null);
  for (let i = kLen - 1; i < len; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kLen + 1; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j];
      if (lows[j] < ll) ll = lows[j];
    }
    fast[i] = hh === ll ? 50 : (100 * (closes[i] - ll)) / (hh - ll);
  }
  const k = smaNullable(fast, dLen);
  const d = smaNullable(k, dLen);
  return { k, d };
}

/** CCI（20） */
export function cci(highs, lows, closes, n = 20) {
  const len = closes.length;
  const out = new Array(len).fill(null);
  const tp = new Array(len);
  for (let i = 0; i < len; i++) tp[i] = (highs[i] + lows[i] + closes[i]) / 3;
  const ma = sma(tp, n);
  for (let i = n - 1; i < len; i++) {
    let md = 0;
    for (let j = i - n + 1; j <= i; j++) md += Math.abs(tp[j] - ma[i]);
    md /= n;
    out[i] = md === 0 ? 0 : (tp[i] - ma[i]) / (0.015 * md);
  }
  return out;
}

/** 布林带：返回 { mid, upper, lower, pctB } */
export function bollinger(closes, n = 20, k = 2) {
  const len = closes.length;
  const mid = sma(closes, n);
  const upper = new Array(len).fill(null);
  const lower = new Array(len).fill(null);
  const pctB = new Array(len).fill(null);
  for (let i = n - 1; i < len; i++) {
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const dd = closes[j] - mid[i];
      s += dd * dd;
    }
    const sd = Math.sqrt(s / n);
    upper[i] = mid[i] + k * sd;
    lower[i] = mid[i] - k * sd;
    const w = upper[i] - lower[i];
    pctB[i] = w === 0 ? 0.5 : (closes[i] - lower[i]) / w;
  }
  return { mid, upper, lower, pctB };
}

/** 能量潮 OBV */
export function obv(closes, volumes) {
  const len = closes.length;
  const out = new Array(len).fill(0);
  for (let i = 1; i < len; i++) {
    const dir = closes[i] > closes[i - 1] ? 1 : closes[i] < closes[i - 1] ? -1 : 0;
    out[i] = out[i - 1] + dir * volumes[i];
  }
  return out;
}

/** 资金流量指标 MFI（滚动 n 根窗口） */
export function mfi(highs, lows, closes, volumes, n = 14) {
  const len = closes.length;
  const out = new Array(len).fill(null);
  const pos = new Array(len).fill(0);
  const neg = new Array(len).fill(0);
  let prevTp = null;
  for (let i = 0; i < len; i++) {
    const tp = (highs[i] + lows[i] + closes[i]) / 3;
    if (prevTp != null) {
      const flow = tp * volumes[i];
      if (tp > prevTp) pos[i] = flow;
      else if (tp < prevTp) neg[i] = flow;
    }
    prevTp = tp;
  }
  for (let i = n; i < len; i++) {
    let p = 0;
    let m = 0;
    for (let j = i - n + 1; j <= i; j++) { p += pos[j]; m += neg[j]; }
    out[i] = m === 0 ? 100 : 100 - 100 / (1 + p / m);
  }
  return out;
}

/** 蔡金资金流 CMF */
export function cmf(highs, lows, closes, volumes, n = 20) {
  const len = closes.length;
  const mfv = new Array(len).fill(0);
  for (let i = 0; i < len; i++) {
    const r = highs[i] - lows[i];
    const m = r === 0 ? 0 : ((closes[i] - lows[i]) - (highs[i] - closes[i])) / r;
    mfv[i] = m * volumes[i];
  }
  const out = new Array(len).fill(null);
  for (let i = n - 1; i < len; i++) {
    let sv = 0;
    let sm = 0;
    for (let j = i - n + 1; j <= i; j++) { sv += volumes[j]; sm += mfv[j]; }
    out[i] = sv === 0 ? 0 : sm / sv;
  }
  return out;
}

/** 超级趋势 Supertrend：返回 { dir(±1), line, since(距上次翻转的 bar 数) } */
export function supertrend(highs, lows, closes, n = 10, mult = 3) {
  const len = closes.length;
  const atrV = atr(highs, lows, closes, n);
  const dir = new Array(len).fill(null);
  const line = new Array(len).fill(null);
  const since = new Array(len).fill(null);
  let upper = null;
  let lower = null;
  let trend = 1;
  let lastFlip = -1;
  for (let i = 0; i < len; i++) {
    if (atrV[i] == null) continue;
    const mid = (highs[i] + lows[i]) / 2;
    const bu = mid + mult * atrV[i];
    const bl = mid - mult * atrV[i];
    if (upper == null) {
      upper = bu;
      lower = bl;
      trend = closes[i] >= mid ? 1 : -1;
      lastFlip = i;
    } else {
      upper = closes[i - 1] > upper ? bu : Math.min(bu, upper);
      lower = closes[i - 1] < lower ? bl : Math.max(bl, lower);
      if (trend === 1 && closes[i] < lower) { trend = -1; lastFlip = i; }
      else if (trend === -1 && closes[i] > upper) { trend = 1; lastFlip = i; }
    }
    dir[i] = trend;
    line[i] = trend === 1 ? lower : upper;
    since[i] = i - lastFlip;
  }
  return { dir, line, since };
}

/** 滚动 Z-Score：使用含当前值在内的最近 n 个有效值；有效值不足 n 个返回 null */
export function rollingZ(values, n) {
  const out = new Array(values.length).fill(null);
  for (let i = 0; i < values.length; i++) {
    if (values[i] == null) continue;
    const start = Math.max(0, i - n + 1);
    let count = 0;
    let m = 0;
    for (let j = start; j <= i; j++) {
      if (values[j] != null) { m += values[j]; count++; }
    }
    if (count < n) continue;
    m /= count;
    let s = 0;
    for (let j = start; j <= i; j++) {
      if (values[j] != null) { const dd = values[j] - m; s += dd * dd; }
    }
    const sd = Math.sqrt(s / count);
    out[i] = sd === 0 ? 0 : (values[i] - m) / sd;
  }
  return out;
}

/** 线性回归斜率（每 bar 的单位变化量） */
export function linregSlope(values, n) {
  const len = values.length;
  const out = new Array(len).fill(null);
  if (len < n) return out;
  const xm = (n - 1) / 2;
  let sxx = 0;
  for (let k = 0; k < n; k++) sxx += (k - xm) * (k - xm);
  for (let i = n - 1; i < len; i++) {
    let ym = 0;
    for (let k = 0; k < n; k++) ym += values[i - n + 1 + k];
    ym /= n;
    let sxy = 0;
    for (let k = 0; k < n; k++) sxy += (k - xm) * (values[i - n + 1 + k] - ym);
    out[i] = sxy / sxx;
  }
  return out;
}

/** N 根收益率：close[i] / close[i-n] - 1 */
export function roc(closes, n) {
  const out = new Array(closes.length).fill(null);
  for (let i = n; i < closes.length; i++) {
    if (closes[i - n]) out[i] = closes[i] / closes[i - n] - 1;
  }
  return out;
}

/** 对数收益率序列（index 0 为 null） */
export function logReturns(closes) {
  return closes.map((c, i) => (i === 0 ? null : Math.log(c / closes[i - 1])));
}

/** 已实现波动：最近 n 根对数收益率的标准差（不含 null） */
export function realizedVol(closes, n = 20) {
  const len = closes.length;
  const out = new Array(len).fill(null);
  if (len <= n) return out;
  const rets = logReturns(closes);
  for (let i = n; i < len; i++) {
    let m = 0;
    for (let j = i - n + 1; j <= i; j++) m += rets[j];
    m /= n;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const dd = rets[j] - m;
      s += dd * dd;
    }
    out[i] = Math.sqrt(s / n);
  }
  return out;
}
