# assets/js 模块规约

> 本目录存放全部浏览器端 JavaScript。遵循根目录 [AGENTS.md](../../AGENTS.md) 的不可协商项。

## 1. 文件与依赖

| 文件 | 职责 | 依赖 |
| --- | --- | --- |
| `workbuddy-cloud-sdk.js` | WorkBuddy 云服务 SDK | 无；**压缩产物，禁止手改** |
| `cloud-config.js` | 公开云配置（endpoint / key / 模型） | SDK |
| `data.js` | 静态数据集 | 无 |
| `engine.js` | 营养规则引擎 | data |
| `session-guard.js` | 外部入口清会话 / 登录建会话 / 站内跳转保会话 | 无 |
| `backend-client.js` | `BalanceBackend`：`x-balance-token`、请求候选、`/api/state` 同步 | 无 |
| `store.js` | 本地会话与按用户隔离的 CRUD、统一社区本地迁移 | data、backend-client |
| `challenge-logic.js` | 打卡挑战纯逻辑（进度/连续/日历/排行/筛选） | 无 DOM；数据由调用方传入 |
| `challenge-ui.js` | 打卡挑战中心 UI（总览/筛选/详情/自定义） | challenge-logic、store、app（包装 goPage） |
| `community-cloud.js` | 真实多模态 AI SDK 实例（不再承载账号与云数据库） | SDK + config |
| `community-forum-logic.js` | 统一社区纯逻辑（饮食/运动分类、话题/榜单/筛选/楼中楼） | 无 DOM；数据由调用方传入 |
| `map-tracker.js` | 腾讯地图轨迹 | 腾讯地图 SDK（可选） |
| `wellness.js` | 饮水/食材/周报纯计算 | 无 DOM；数据由 app/store 传入 |
| `market-logistics.js` | 集市运费/优惠券/积分/支付/状态机/物流纯规则 | 无 DOM |
| `market-cloud.js` | 运动集市本地目录与订单/评价数据层 | store |
| `report-client.js` | 举报提交与回执 | backend-client |
| `admin-console.js` | 管理员纯治理台五模块（仅 admin.html 加载） | backend-client |
| `app.js` | 用户端主控与 UI | 以上业务模块 |
| `community-forum-ui.js` | 统一社区 UI（瀑布流/侧栏/详情/图片可选发布器/举报入口） | community-forum-logic、store、backend-client、app（覆盖社区渲染入口） |
| `market-ui.js` | 运动集市 UI（分类/搜索/购物车/下单/评价） | market-cloud、community-cloud、app（包装 goPage） |
| `coach-ui.js` | AI 教练自由对话 | community-cloud（LLM）、config、store、app（包装 goPage） |
| `food-atlas-data.js` | 离线食物图鉴静态数据（361 条，自动生成） | `scripts/build-advanced-data.js` 生成；无运行时依赖 |
| `workout-library-data.js` | 离线训练动作库静态数据（215 条，自动生成） | `scripts/build-advanced-data.js` 生成；无运行时依赖 |
| `food-atlas.js` | 食物图鉴筛选/对比/克数换算与 `#food-atlas` 页面 | food-atlas-data、store、app（包装 goPage） |
| `workout-lab.js` | 动作库/伤病筛查/周期化计划与 `#workout-lab` 页面 | workout-library-data、store、app（包装 goPage） |
| `insights-logic.js` | 洞察统计纯逻辑（趋势/相关/预测/评分/导出） | 无 DOM；数据由调用方传入 |
| `insights-ui.js` | 内联 SVG 图表与 `#insights` 页面 | insights-logic、store、achievements、app（包装 goPage） |
| `achievements.js` | 55 枚成就徽章与 10 级经验墙 | store、insights-logic、workout-lab.state |
| `meal-prep.js` | 周备餐排餐/分区购物清单/备餐时间线 | food-atlas-data、food-atlas、store、app（包装 goPage） |
| `advanced-ui.js` | 五个进阶分区顶部的统一 `.adv-subnav` | app（点击调用 `goPage`） |
| `local-config.example.js` | 地图密钥配置模板（占位符） | 无；复制为 `local-config.js`（gitignore）后生效 |

所有文件都是 `(function (global) { ... })(window)` 形式的 IIFE，末尾挂 `global.BalanceXxx`。新增模块必须沿用该模式，并在 `index.html` 中按根规约 §3.2 依赖顺序引入：`backend-client.js` 先于 `store.js`；`community-forum-ui.js` 覆盖统一社区渲染入口，`challenge-ui.js` / `market-ui.js` / `coach-ui.js` / `food-atlas.js` / `workout-lab.js` / `insights-ui.js` / `meal-prep.js` 通过包装 `BalanceApp.goPage` 接入，须排在 `app.js` 之后；`advanced-ui.js` 注入子导航。`*-data.js` 为自动生成产物，禁止手改。

## 2. engine.js 规约

- 营养公式集中在 `calcBMR` / `calcTarget`：BMR 用 Mifflin-St Jeor，减脂 ×0.8、增肌 ×1.12。
- 忌口收集统一走 `collectAvoidIds`（健康状况 + 过敏原 + 饮食偏好），新增规则要在 `data.js` 对应表补全 `avoid` 数组。
- `generateDayMenu` 的去重、配额、加料逻辑改动后，必须验证四餐菜名不重复。
- 热量计算以最终食材为准（`FOODS.find(x => x.name === it.food)`），显示与用料必须一致。
- 输出是「科学估算而非医疗诊断」，不要在文案里写成处方。

## 3. store.js 规约

- `KEY` 常量集中定义；新增键必须同步更新 `resetAll()`。
- 个人数据一律 `this._userKey(KEY.X)`；社区只有 `KEY.POSTS` 一份，旧 `balance_sport_posts` 在 `getPosts()` 中一次性迁移并删除。
- 读写包在 `read()` / `write()` 的 try-catch 里，localStorage 不可用时静默降级。
- 容量上限：打卡 120、日记 200、体重 180、饮水 500、收藏 100；超出从尾部截断。
- 饮水撤销按记录 id 删除；收藏必须复制食材与步骤快照；购物清单重复加入时合并同名食材克数。
- 日期用本地 `localDate()` / `localTime()`，禁止用 `toISOString()` 取日期（UTC 会让中国用户看到昨天）。
- 版本等元数据用独立键，不要挂数组属性（JSON 序列化会丢）。

## 4. app.js 规约

### 4.1 结构
- 顶部缓存依赖：`const E = global.BalanceEngine` 等；DOM 快捷方式 `$` / `$$`。
- 纯函数（解析、规整、计算、图表）集中在文件中部，UI 方法在 `App` 对象里。
- 新增纯函数应加入 `tests/helpers.js` 的 `exposeInternals` 注入列表，便于直接测试。

### 4.2 AI 调用
- 统一走 `askLLM` / `collectAnswer`，兼容三种流式返回形态。
- 系统提示词改动要同时评估：份量单位、标签与步骤矛盾、四餐多样性、厨房条件。
- 模型输出经 `normalizeMenuResult` 规整后才交给渲染；字段缺失要有合理兜底。
- 拍照识别走真实多模态模型（`image_url` + 流式），成功扣 20 积分；`capability_disabled` 等错误统一提示「AI 能力暂不可用，请稍后重试」，禁止本地启发式冒充 AI。

### 4.3 渲染
- `renderRecipes` / `renderPlan` / `renderDashboard` 等用模板字符串 + `esc()` 转义，防 XSS。
- 所有用户可控文本（菜名、笔记、昵称）必须经 `esc()`。
- 列表渲染后重新绑定事件监听器，不要依赖事件委托的隐式行为。

### 4.4 仪表盘
- 热量目标优先级：`S.getKcalGoal()` > `plan.target.kcal` > 显示「—」。
- 剩余热量负数显示 0 并给红色提醒，不要显示负数。
- 运动打卡增删后调用 `this.renderEnergy()` 刷新总账。

## 5. map-tracker.js 规约

- 只使用腾讯地图 JS API；Key 来自被 gitignore 的 `assets/js/local-config.js`（`window.BALANCE_TMAP_KEY`），`index.html` 仅保留空占位符兜底，禁止写入真实值。
- 定位坐标 WGS-84，绘制前用 `wgs84ToGcj02` 转 GCJ-02；境外坐标不转换。
- 距离用 8 秒质心 + Haversine 累计，过滤 > 30m/s 跳点与静止抖动。
- 无地图 SDK / 无定位权限时降级示意图，功能不中断。
- 坐标只存本机，不上云、不进社区数据。

## 6. cloud-config.js / community-cloud.js 规约

- `publishableKey` 可下发前端；服务端按 Origin 校验，不要在此放私密密钥。
- 模型名用 `auto`，避免绑定具体模型导致下线后调用失败。
- 账号、社区、举报与订单统一走 `BalanceBackend`（同源 `server.js`）；本模块只提供 AI SDK 实例，AI 失败明确提示「AI 能力暂不可用，请稍后重试」。

## 6a. community-forum-logic.js / community-forum-ui.js 规约

- 纯逻辑与 UI 分离：`community-forum-logic.js` 不碰 DOM，负责 `parsePost`、`normalizeCategory`、`timeToMs`、话题统计、热度排序、热帖榜、楼中楼评论解析、分页；`community-forum-ui.js` 负责单一社区瀑布流、详情轮播、图片可选发布器、举报入口与侧栏。
- 示例帖的图集通过 `LOOKBOOK` 按 id 注入，必须兼容 localStorage 中已有的旧数据（缺图不报错）。
- 所有用户可控文本（标题、正文、昵称、评论、话题）写入 innerHTML 前经 `esc()`；侧栏与弹窗统一使用事件委托，重渲染后不丢监听。
- 详情轮播切图时只更新图片区，不重建评论区，避免丢失未发送的评论草稿。
- 复制运单号 / 笔记链接一律走带降级（`execCommand` + textarea）的 `copyText()`，不在 `file://` 下静默 reject。

## 6b. challenge-logic.js / challenge-ui.js 规约

- 日期统一本地 `YYYY-MM-DD`；连续天数以「今日或昨日」为锚点，历史最长连续独立计算；不依赖 `toISOString()`。
- 挑战状态走 `BalanceStore` 的 `KEY.CHALLENGES`（`{ joined, created }`），用户隔离、打卡记录上限 120、自定义挑战上限 20，纳入导出导入与 `resetAll()`。
- 达标判定读取饮食 / 运动 / 饮水记录，未记录时允许手动补卡；完成后解锁徽章且不重复解锁。
- `challenge-ui.js` 通过包装 `BalanceApp.goPage` 接入；跳社区分享话题时调用 `BalanceCommunityForumUI.focusTopic()` 并高亮筛选。

## 6c. market-logistics.js / market-cloud.js / market-ui.js 规约

- 商品表公共读；购物车 / 订单 / 评价按 `owner_id` 隔离；未登录云账号时落到本地存储，键格式 `balance_market_*`。
- 下单流程：写订单 → 逐件扣库存 / 加销量（失败不回滚，仅记录）→ 清空购物车；数量一律 `Math.max(0, Math.floor(n))`。
- 所有用户可控文本（商品名、评价、昵称）渲染前经 `esc()` 转义。
- `market-ui.js` 通过包装 `goPage` 接入，重复进入集市不应重复加载（`state.loaded` 去重）。
- 库存 / 售罄 / 云失败都有兜底文案，不静默失败。
- 价格明细 / 优惠券 / 30 分钟支付超时 / 分包裹 / 物流时间轴 / 售后 / GCJ-02 路线节点属于纯逻辑，统一放在 `market-logistics.js`，便于单测。
- 内置演示商品 12 件的 `image` 必须指向真实存在的 `assets/images/market/1.jpg`～`12.jpg`，且名称与图片内容一致。
- `file://` 协议下云端请求须设超时并降级到内置目录；先调用 `renderGrid()` 绑定卡片事件，再插入离线提示条，避免降级后按钮失效。

## 6d. coach-ui.js 规约

- AI 教练复用 community-cloud 的云客户端，模型名跟随 `recipeModel`（默认 `auto`），自由文本对话不加 `response_format`。
- 流式返回兼容 ReadableStream / async iterable / Promise 三种形态，统一走 `collectAnswer`。
- 系统提示词注入用户热量 / 饮水目标（来自 store），明确「不做医疗诊断、不编造数据、200 字以内」。
- 错误码经 `aiErrorMessage` 映射为友好文案；`SDK_UNAVAILABLE` / `capability_disabled` 单独提示。
- 通过包装 `goPage` 在进入 `#coach` 时刷新上下文，不侵入 `app.js`。

## 6e. 进阶工具模块规约（v1.8）

- 纯逻辑与 UI 分离：`insights-logic.js` / `food-atlas.js` 与 `workout-lab.js` 的统计、筛选、评分、预测、校验均为纯函数；UI 层只做模板渲染与事件委托。
- 静态 `*-data.js` 由 `scripts/data-source/` 源表经构建器生成并入库，禁止手改；运行时不依赖构建脚本，也不发网络请求。
- 新增食物 / 动作数据一律改源表后跑 `node scripts/build-advanced-data.js`，校验唯一 ID、分类、MET / 难度、宏量自洽；生成物不计入 V8 行覆盖率，由构建期校验与数据完整性单测保障。
- 所有用户可控文本与数据字段写入 innerHTML 前经 `esc()`；筛选标签 `white-space: nowrap`，卡片与长文本容器 `min-width: 0` 防溢出，390px 下 0 横向滚动。
- `food-atlas.js` 记入饮食调用 `BalanceStore.addFood`；`meal-prep.js` 写入购物清单调用 `store.addShoppingItems()`，调用前先确认接口存在，不臆造 store 方法。
- `achievements.js` 的指标全部由本机真实记录推导，不额外写库；`planGenerated` 读取 `BalanceWorkoutLab.state.plan`，避免依赖不存在的 store 方法。
- `insights-ui.js` 图表全为内联 SVG（折线 / 环图 / 雷达），不引入图表库；`getPlan()` 可能返回 null，取值须兜底。
- 各页面 `boot()` 在 `DOMContentLoaded` 时包装 `BalanceApp.goPage`，用 `app.__xxxBound` 防重复包装；离开页面时关闭详情弹窗并释放 `ch-lock`。

## 7. 修改后自检

```bash
node --check assets/js/<改动文件>.js
npm test
npm run test:coverage
```
