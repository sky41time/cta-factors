# CTA 多因子看板

加密 + 美股的多因子、多周期多空信号看板。**纯静态站点**（零依赖、零构建），部署在 GitHub Pages 上，由 GitHub Actions 定时预取美股行情。

在线地址：<https://sky41time.github.io/cta-factors/>

## 功能（MVP）

- **自选列表**：默认 BTC / ETH / SOL / BNB / XRP / DOGE + AAPL / NVDA / TSLA / MSFT / SPY / QQQ，可任意添加（加密或美股），保存在浏览器 `localStorage`
- **自选总览**：按日线综合多头概率排序的卡片，含 4 个周期的概率条
- **因子热力矩阵**：19 个因子 × 4 个周期（15分 / 1时 / 4时 / 日线），绿多 / 红空 / 灰中性，颜色深浅表示强度
- **分组可折叠**：趋势 6 / 动量 6 / 均值回归 3 / 波动 1 / 量能 3
- **因子详情**：点击因子名查看定义、文献出处、各周期当前信号、原始读数与样本内命中率
- **综合多头概率**：每个周期一个合成分数

## 因子清单（19）

| 类别 | 因子 |
|---|---|
| 趋势 | SMA 20/50、SMA 50/200、EMA 斜率、MACD、ADX/DMI、超级趋势 Supertrend |
| 动量 | ROC 10、ROC 20、ROC 60、RSI 14、随机指标、CCI 20 |
| 均值回归 | 布林 %B、价格 Z 分数(20)、RSI(2) |
| 波动 | ATR 通道 |
| 量能 | OBV 斜率、资金流量 CMF、MFI 14 |

## 算法口径

1. 每个因子输出 −1（空）~ +1（多）的信号：原始读数经波动率或极差归一后截断到 `[-1, 1]`
2. 类别内因子信号等权平均
3. 五大类等权汇总得 `raw`
4. 乘分散乘数 `min(2.5, √(N / (1 + (N−1) × 0.35)))` 后封顶到 ±1 得 `S`
5. 综合多头概率 `= 1 / (1 + e^(−3S))`（`S = 0` 为 50%，`S = ±1` 约为 95% / 5%）

> 该数值是**因子投票的映射**，不是未来涨跌胜率。

## 数据来源与延迟

| 市场 | 来源 | 方式 | 延迟 |
|---|---|---|---|
| 加密 | Binance 公共行情接口（`data-api.binance.vision` → `api.binance.com`），备用 Gate.io | 浏览器运行时直连（支持 CORS），失败自动换源并冷却 3 分钟 | 秒级 |
| 美股 | Yahoo Finance | GitHub Actions 每小时第 17 分钟预取到 `data/equities/<SYMBOL>.json` 并随站发布 | 小时级 |

- 美股 4 小时线由 1 小时线按纽约交易日聚合（每 4 根合成 1 根）
- 新增美股代码：把代码加入 `src/universe.js` 的 `EQUITY_UNIVERSE`，推送到 `main` 后手动触发一次 Actions（或等下一次定时任务）
- 浏览器端缓存 TTL：15分 45s / 1时 90s / 4时 5min / 日线 10min；页面每 45 秒轮询一次（遵守 TTL）

## 本地开发

```bash
npm test                  # 指标与因子单元测试（node:test，无依赖）
npm run serve             # http://localhost:5173/
npm run fetch-equities    # 手动预取美股缓存（需可访问 Yahoo Finance 的网络）
ONLY=AAPL,SPY npm run fetch-equities   # 只拉部分代码
```

## 部署

`.github/workflows/pages.yml`：推送 `main` 时执行测试 → 打包 → 发布 GitHub Pages；定时任务（每小时第 17 分）与手动触发时额外预取美股缓存并自动提交到仓库。

- 仓库 Settings → Pages → Source 需为 **GitHub Actions**
- 需要权限：`contents: write`、`pages: write`、`id-token: write`

## 目录结构

```
index.html                 单页入口
assets/styles.css          深色主题样式
src/
  main.js                  状态、渲染与交互
  data.js                  行情抓取（加密直连 / 美股读静态缓存）
  indicators.js            技术指标库（SMA/EMA/RSI/MACD/ATR/ADX/Stoch/CCI/BOLL/OBV/MFI/CMF/Supertrend…）
  factors.js               19 个因子定义、命中率、综合概率
  universe.js              默认自选与美股清单
data/equities/<SYMBOL>.json  美股行情缓存（Actions 生成）
scripts/fetch-equities.mjs 美股预取脚本
scripts/serve.mjs          本地静态服务器
tests/basic.test.mjs       单元测试
```

## 免责声明

仅供信息展示与学习研究，不构成任何投资建议或交易依据。加密与股票均可能出现大幅亏损；信号可能滞后、失真或数据缺失。
