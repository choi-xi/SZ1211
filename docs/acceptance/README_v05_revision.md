# 验收截图版本说明

- `01-*.png` 至 `23-*.png`、`v04_merge_*.png`、`14/15/16-v03-*.png` 等旧截图：**均属修订前版本**（土地市场数据为课程原序列，2013 同比显示 462.28%），保留作为历史验收记录，不代表当前数据状态。
- `v05_land_revision_*.png`：**2026-12-15 土地市场数据修订后**的验收截图。
  - `v05_land_revision_market.png`：平台首页（空间演变模块）。
  - `v05_land_revision_market_2013.png`：土地市场模块 2013 年，土地市场金额 486.82 亿元、指标旁低存在感小问号、无黄色警告块。
  - `v05_land_revision_qm_popover.png`：悬浮问号浮层（深色、未裁剪；含 L01/L04/L05，原值 548.48 → 采用值 486.82、核查状态与来源链接）。
  - `v05_land_revision_stages.png`：阶段分析（候选节点同比 309.95%；1999—2012 均值 91.66/中位数 72.83；2013—2022 均值 739.5/中位数 735.99）。
- 截图工具：`node scripts/screenshot_market.js <out.png> [--hover-qm|--scroll-stages]`（本机 Edge 无头模式，CDP 驱动）。
