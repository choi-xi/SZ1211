# 智绘鹏城 · 深圳市历史文化记忆数字孪生平台 · Web 静态版

> **母版的前端设计一个都没改**：`index.html`（67,648 字符，941 行结构）与 `style.css`（85,525 字节 / 3,337 行）
> 原样复用，只把"三维场景 `<div id="map">`"换成一个 Canvas 2D 底图，数据改为静态 JSON。
> 登录页、顶部导航、侧边工具栏、统一右侧面板、时光长河、APEC 专题、小忆立绘——全部是原版那份设计与样式。

| 登录页（原版玻璃拟态） | 主界面（原版导航 + 工具栏） |
|---|---|
| ![登录](docs/screenshots/01-login.jpg) | ![主界面](docs/screenshots/02-main.jpg) |
| **地点详情（原版统一面板）** | **时光长河（原版信息卡 + 事件轴）** |
| ![详情](docs/screenshots/03-poi-detail.jpg) | ![时光长河](docs/screenshots/04-history.jpg) |
| **文化记忆 · 鹏城诗词** | **APEC 2026（原版金色专题）** |
| ![诗词](docs/screenshots/05-cultural.jpg) | ![APEC](docs/screenshots/06-apec.jpg) |
| **底图：高德卫星影像（放大 2.8×，GCJ-02 已纠偏）** | |
| ![卫星底图](docs/screenshots/07-satellite-zoom.jpg) | |

---

## 一、做了什么 / 没做什么

| 维度 | 母版（三维数字孪生） | 本仓（Web 静态版） |
|---|---|---|
| 前端设计 | `index.html` + `style.css` + 内联样式 | **原样保留**（仅新增 `static/static.css` 做必要补偿，见下） |
| 三维场景 | iClientX + Cesium + 5 个 GLB 地标（811 MB） | 换成 **Canvas 2D**：**高德卫星影像（在线，唯一底图）+ 真实行政区边界 + 原版 `poi_icon / poem_icon` 图标** |
| 数据服务 | iServer REST + 3 个 `.udbx`（295 MB） | **静态化 JSON**（1.1 MB），直接 fetch |
| AI 导览 / TTS | DashScope Key + Vite 代理 | 移除（静态站点不能带密钥）；小忆改为静态立绘 + 提示气泡 |
| 图片/音视频 | 172 MB 图 / 48 MB 音 / 19 MB 视频 | 只保留必要图片，缩放后 7.9 MB |
| 部署 | 本机 iServer + Vite | **任意静态托管，GitHub Pages 即可** |

内容规模：**19 处记忆地标（含 64 张实景图）· 98 首鹏城诗词（65 处地名）· 7 个时光纪元 · APEC 9 篇章 + 19 个成员经济体 · 2 万条路网采样**。

## 二、本地预览（30 秒）

`fetch` 不允许读 `file://`，必须起静态服务器：

```powershell
cd new1211
python -m http.server 8000
# 打开 http://localhost:8000/
```

深链（方便给别人直接看某一屏）：

| 链接 | 打开内容 |
|---|---|
| `/#enter` | 跳过登录页直接进主界面 |
| `/#enter,poi:1` | 主界面 + 南头古城详情面板 |
| `/#enter,cultural` | 主界面 + 文化记忆诗词面板 |
| `/#enter,migration` | 主界面 + 全国入深人口迁徙面板 |
| `/#history` | 时光长河 |
| `/#apec` | APEC 2026 专题 |
| `/#enter,zoom:2.8` | 主界面并放大 2.8 倍 |

登录页保留原版两种入口：「进入系统」（随便填账号密码即可）与「管理员模式」（自动填 `admin/123456`，与母版一致）。

## 二·五、底图：在线高德卫星影像（唯一底图，无切换选项）

地图底图固定使用 **高德卫星影像瓦片**，不提供其他底图选择：

```
https://webst{01..04}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}
```

实现要点（`static/boot.js`）：

1. **瓦片按需加载**：按当前视野与缩放自动挑选层级（1 张瓦片 ≈ 256px），只请求命中的 z/x/y，并做内存缓存；拖拽/缩放后自动请求新瓦片，所以放大是**真的更清晰**，不是把一张图放大。
2. **GCJ-02 纠偏**：高德瓦片是「火星坐标」GCJ-02，本项目的行政区边界与 POI 是 WGS84，两者在深圳相差约 **500 m**。因此每张瓦片按其四角的 GCJ 经纬度用标准算法反算成 WGS84 再投影，边界与影像才能贴合（截图里海岸线与青色边界基本重合）。
3. **CORS 与画布**：高德响应带 `Access-Control-Allow-Origin: *`，配合 `crossOrigin='anonymous'` 即可安全 `drawImage` 进 Canvas，画布不被污染 —— 「城市肌理海报」导出仍然可用（万一被污染会给出提示而不是静默失败）。
4. **离线兜底**：瓦片连续加载失败时自动退回「本地边界 + 20,000 条路网采样」纯矢量底图，并提示一次，不会白屏。

> 早前版本曾接过超图 `iserver.supermap.io` 的在线底图（WMS / REST 出图），按你的要求已**全部移除**：
> 现在工程里没有任何超图底图代码，只保留高德卫星影像这一种底图。


## 三、部署到 GitHub Pages

```powershell
cd new1211
git init -b main
git add -A
git commit -m "feat: 深圳文化记忆平台 Web 静态版（保留原版前端设计）"
git remote add origin https://github.com/<你的账号>/<仓库名>.git
git push -u origin main
```

仓库 **Settings → Pages → Deploy from a branch → `main` / `(root)`**，约 1 分钟后访问
`https://<你的账号>.github.io/<仓库名>/`。仓库已带 `.nojekyll`。

## 四、目录结构

```
new1211/                      ← 仓库根，直接发布
├── index.html                ← 【母版原文件】941 行结构一个没动（只删了 iClientX 脚本、改了入口 script）
├── style.css                 ← 【母版原文件】85,525 字节，逐字节复制
├── static/
│   ├── static.css            ← 新增：Canvas 占位、面板宽度补偿、诗词卡片、toast（不动母版规则）
│   └── boot.js               ← 新增：把母版 DOM 接到静态数据（唯一的新逻辑）
├── data/                     ← 静态化数据 1.1 MB（由 UDBX 导出）
│   ├── meta.json / poi.json / poems.json / boundary.json / roads.json
│   └── migration.json / timeline.json / apec.json
├── images/page0.png          ← 母版登录页背景（1600px 压缩版，2.4 MB）
├── media/                    ← 缩放后的图片：history 老照片 / poi 实景 / apec / flags / ui 图标与小忆立绘
├── docs/screenshots/         ← 本文档配图
└── tools/                    ← 构建期脚本（不参与运行，可删）
    ├── sm_geom.py            ← SuperMap SmGeometry BLOB 解析器（本项目逆向并全量验证）
    └── export_static.py      ← UDBX → JSON + 图片缩放 一键导出
```

## 五、原版 DOM 是怎么接上静态数据的（boot.js 做的那点事）

| 母版行为 | 静态版实现 |
|---|---|
| `auth.js` 登录：填 `admin/123456` → 1s 过渡 → `#login-screen` 加 `.hidden`、`#map-container` 去掉 `.hidden` → `init3DScene()` | `boot.js` 的 `enterSystem()`：同样的过渡与 class toggle，把最后一步换成 `initMapCanvas()` |
| `scene3d.js` `new iClientX.Viewer('map')` | 在 `#map` 内插入 `<canvas class="map2d">`，自绘边界/路网/图标 |
| `markers.js` 三维 billboard + `.map-label-glass`（仅 hover 显示） | Canvas 直接绘制母版的 `poi_icon.png / poem_icon.png`；hover 时复用同一个 `.map-label-glass` 元素显示地名 |
| `data-loader.js` 向 iServer 查 POI / 诗词 | `fetch('data/poi.json')`、`fetch('data/poems.json')` |
| `poi-physical.js` 渲染 `#poi-address / #poi-categories / #poi-images / #poi-avg-score / #poi-score-stars / #poi-description / #poi-history / #poi-reviews-list` | 同一批 DOM、同一套面板，内容来自静态 JSON（评论改存 localStorage） |
| `ui-panels.js` 面板页签/折叠/子菜单 | 按母版同样的 `.active` / `.collapsed` / `style.display` 语义重新接线 |
| `history-mode.js` 动态创建时光长河覆盖层 | **照抄母版覆盖层的结构与内联样式**（年份徽章 / 信息卡 / 事件轴 / 上一章下一章 / 滑块 / 播放 / 退出） |
| `apec-mode.js` 动态创建 `#apec-overlay` | 沿用母版金色配色与右侧故事面板结构（章节标题 / 导语 / 发展详情 / 关键数据 / 19 国旗帜墙 / 底部事件轴） |
| `migration` 统计 + ECharts 柱图 | 同一 `#migration-panel`，`#echarts-migration` 内用 **原版引入的 ECharts 5.5 CDN** 画图 |
| `city-texture.js` 截取三维视角生成海报 | 改截 **2D 路网肌理**（同样输出 800×800 PNG + 大标题，可下载） |
| `poi-heatmap.js` 三维热力图 | 改在 Canvas 上做径向渐变热力（半径/色带沿用原版三项设置） |

## 六、静态版对母版的**唯一改动**（都在 `static/static.css`，不动 `style.css`）

1. `#map canvas.map2d` —— 给 2D 画布做定位；
2. `#poi-review-panel / #migration-panel` 宽度 344px、右距 18px —— 母版里面板页签在 320px 宽下会把右上角关闭按钮顶出屏幕 10~30px（三维版同样存在），这里只做尺寸补偿；
3. 诗词卡片 `.sx-poem`、分类胶囊 `.sx-chip`、提示 `.sx-toast` —— 母版这些内容由运行时注入的 `<style>` 定义，静态版用等价样式重写；
4. `#poi-images img` 高度、`#ap-flag-grid .ap-flag-cell` 等少量细节。

## 七、数据是怎么「静态化」的

三个 `*.udbx` 本质是 SQLite（SpatiaLite 容器），用 Python 标准库即可直读，**不需要 iServer、不需要 SuperMap SDK**：

| 数据集 | 来源表 | 导出 |
|---|---|---|
| 记忆地标 | `POI_dataset.udbx` → `poi_dataset_import_P` | `poi.json`（19 行 × 11 字段 + 经纬度 + 实景图索引） |
| 鹏城诗词 | `POI_poem.udbx` → `poem` | `poems.json`（98 行） |
| 行政区边界 | `SZMS.udbx` → `T440300` / `T810000` | `boundary.json`（深圳 9 面 / 香港 18 面，逐环抽取 + 抽稀） |
| 路网 | `SZMS.udbx` → `深圳路网` | `roads.json`（源 121,854 条取 20,000 条采样，紧凑整型编码） |
| 迁入人口 | `SZMS.udbx` → `city_in_migration_2020` / `Province_in_migration_2020` | `migration.json`（已剔除 `total`、`其余…` 聚合行） |
| 时空叙事 / APEC | `2成果数据/public/data/timeline.json`、`apec_story.json`、`apec_countries.json` | 文案原样保留，图片路径改写到 `media/` |

几何 BLOB 布局（已在 `tools/sm_geom.py` 文档头写明并全量验证）：

```
0x00 | 字节序 | SRID(int32) | MBR(4×double) | 类码(int32)
点几何：43 字节后直接是 (x,y) double 对
面/线：43..46 = 部件数；之后每部件 [4B 标记][1B 0][可选 4B 闭合位][4B 点数][16×n 坐标]
```

重新导出（母库需在原路径，或改脚本顶部 `SRC`）：

```powershell
cd new1211
python tools\export_static.py           # 全量：写 data/ + media/ + images 引用
python tools\export_static.py --probe   # 只打印统计，不落盘
```

## 八、与母库的关系 / 没进本版的资产

本目录**只读引用** `../2成果数据`，一个字节都不改。未进入静态版的资产：

| 资产 | 体积 | 说明 |
|---|---|---|
| `public/iClientX/` | 55.5 MB | 三维 SDK，静态版不用 |
| `public/models/*.glb` | 811.7 MB | 5 个地标模型（市民中心 572.7 MB 等） |
| `public/music` / `videos` / `postcard` | 77.9 MB | 音视频与明信片图库 |
| `*.udbx`（3 个） | 295.1 MB | 已被静态化为 JSON |
| `images/**` 原图 | 172.9 MB | 仅按需缩放保留（7.9 MB） |

## 九、已知限制（有意为之）

1. **无三维**：GLB 模型、S3M 瓦片、影像卷帘、第一人称漫游、三维模型管理面板均不可用（点按钮会给出静态版提示）。
2. **无 AI**：小忆的对话/TTS/明信片生成依赖 DashScope Key，静态站点不放密钥；小忆保留静态立绘与点击气泡。
3. **底图**：在线高德卫星影像（唯一底图来源）；未联网时自动退化为本地边界 + 路网采样自绘（暗色矢量观感）。
4. **路网是采样**：20,000 / 121,854 条（≈16%），仅作视觉肌理。
5. **诗词坐标**是「地名点位」，同一地名多首诗词共点。
6. **APEC 专题为结构复刻**：母版该覆盖层含视频播放器、7 张图表卡（外贸/地铁/港口/R&D/PCT/人口）、世界平铺地图与 SVG 引导线，数据源在 `apec_story.json` 的 `trade/metro/ports/rd/pct/populations/…` 字段里；静态版只接了章节文案、关键数据、19 国旗帜墙与事件轴，**如需把那些图表卡也接上，可继续补**。
7. **母版转场图** `images/history/mcdonalds_1990.png` 在母库中不存在，已按别名映射到实际文件 `麦当劳.png`。

## 十、致谢

数据来自本项目团队制作的深圳市历史文化记忆专题库（SuperMap UDBX）；图文版权归原作者/项目组所有，仅供课程与竞赛展示。
