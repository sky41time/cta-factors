// 数据层：加密行情运行时直连交易所公开接口；美股读取 GitHub Actions 预取的静态 JSON 缓存。

export const TF_IDS = ['15m', '1h', '4h', '1d'];
export const TF_LABELS = { '15m': '15分', '1h': '1时', '4h': '4时', '1d': '日线' };
/** 各周期客户端缓存有效期（毫秒） */
export const TF_TTL = { '15m': 45_000, '1h': 90_000, '4h': 300_000, '1d': 600_000 };

const BINANCE_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const GATE_HOST = 'https://api.gateio.ws';
const SOURCE_COOLDOWN = 180_000;
const cooldownUntil = new Map();

const inCooldown = (name) => (cooldownUntil.get(name) || 0) > Date.now();
const markCooldown = (name) => cooldownUntil.set(name, Date.now() + SOURCE_COOLDOWN);

class HttpError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function fetchJson(url, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new HttpError(res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** 加密 K 线：Binance（主）→ Binance 备用域名 → Gate.io */
async function fetchCryptoBars(symbol, tfId) {
  for (const host of BINANCE_HOSTS) {
    const key = `binance:${host}`;
    if (inCooldown(key)) continue;
    try {
      const raw = await fetchJson(`${host}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${tfId}&limit=600`);
      if (!Array.isArray(raw) || raw.length < 60) throw new Error('返回数据不足');
      return raw.map((k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
    } catch (err) {
      if (err instanceof HttpError && err.status === 400) throw new Error('无效的交易对');
      markCooldown(key);
    }
  }
  if (!inCooldown('gate')) {
    try {
      const pair = symbol.endsWith('USDT') ? `${symbol.slice(0, -4)}_USDT` : symbol;
      const raw = await fetchJson(`${GATE_HOST}/api/v4/spot/candlesticks?currency_pair=${encodeURIComponent(pair)}&interval=${tfId}&limit=600`);
      if (!Array.isArray(raw) || raw.length < 60) throw new Error('返回数据不足');
      // Gate 行格式：[时间戳(s), 计价成交额, 收盘, 最高, 最低, 开盘, 基础成交量, ...]
      return raw
        .map((a) => ({ t: +a[0] * 1000, o: +a[5], h: +a[3], l: +a[4], c: +a[2], v: +a[6] }))
        .sort((a, b) => a.t - b.t);
    } catch (err) {
      if (err instanceof HttpError && err.status === 400) throw new Error('无效的交易对');
      markCooldown('gate');
    }
  }
  throw new Error('行情源暂不可用，请稍后重试');
}

const equityFiles = new Map(); // symbol -> { file, at }
const EQUITY_FILE_TTL = 5 * 60_000;

async function fetchEquityFile(symbol) {
  const cached = equityFiles.get(symbol);
  if (cached && Date.now() - cached.at < EQUITY_FILE_TTL) return cached.file;
  let res;
  try {
    res = await fetch(`./data/equities/${encodeURIComponent(symbol)}.json`, { cache: 'no-store' });
  } catch {
    throw new Error('网络不可用');
  }
  if (!res.ok) throw new Error('NO_DATA');
  const file = await res.json();
  equityFiles.set(symbol, { file, at: Date.now() });
  return file;
}

async function fetchEquityBars(symbol, tfId) {
  const file = await fetchEquityFile(symbol);
  const node = file.timeframes?.[tfId];
  if (!node || !Array.isArray(node.bars) || node.bars.length < 60) throw new Error('NO_TF');
  const bars = node.bars.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
  return bars;
}

/**
 * 加载某个标的的 K 线。
 * @returns {Promise<{bars: Array<{t:number,o:number,h:number,l:number,c:number,v:number}>, meta: object}>}
 */
export async function loadBars(symbol, kind, tfId) {
  if (kind === 'equity') {
    const bars = await fetchEquityBars(symbol, tfId);
    return { bars, meta: { source: 'yahoo-cache', delayed: true } };
  }
  const bars = await fetchCryptoBars(symbol, tfId);
  return { bars, meta: { source: 'binance', delayed: false } };
}
