// 自选与标的清单（前端与抓取脚本共用的单一数据源）

// 定时预取行情缓存的美股清单（scripts/fetch-equities.mjs 使用）
export const EQUITY_UNIVERSE = [
  'AAPL', 'NVDA', 'TSLA', 'MSFT', 'AMZN', 'META', 'GOOGL', 'SPY', 'QQQ',
];

// 首次访问时的默认自选列表
export const DEFAULT_WATCHLIST = [
  { symbol: 'BTCUSDT', kind: 'crypto' },
  { symbol: 'ETHUSDT', kind: 'crypto' },
  { symbol: 'SOLUSDT', kind: 'crypto' },
  { symbol: 'BNBUSDT', kind: 'crypto' },
  { symbol: 'XRPUSDT', kind: 'crypto' },
  { symbol: 'DOGEUSDT', kind: 'crypto' },
  { symbol: 'AAPL', kind: 'equity' },
  { symbol: 'NVDA', kind: 'equity' },
  { symbol: 'TSLA', kind: 'equity' },
  { symbol: 'MSFT', kind: 'equity' },
  { symbol: 'SPY', kind: 'equity' },
  { symbol: 'QQQ', kind: 'equity' },
];
