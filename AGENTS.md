# balance 减脂健康管理平台 · 项目规约

> 本文件是 AI 代理在本项目中的行为契约。所有代理在本目录及子目录工作时必须遵守。
> 子目录若有自己的 `AGENTS.md`，以子目录规约优先；冲突时以本文件的「不可协商项」为准。

## 0. 不可协商项

1. **不改动 `workbuddy-cloud-sdk.js`**：这是压缩产物，升级只能整体替换。
2. **不把密钥或明文密码写进公开文档、日志或仓库**：地图 Key 只放在被 gitignore 的 `assets/js/local-config.js`；`index.html` 仅保留空占位符；publishableKey 可在 `cloud-config.js` 明文；服务端密码一律 `scrypt$` 单向哈希，禁止明文落盘或出现在管理界面。
3. **不引入第三方运行时依赖 / 构建步骤**：`npm start` 仅用 Node.js 内置模块即可启动完整平台。
4. **不直接发布到线上**：任何线上覆盖都必须先运行测试，再经用户确认。
5. **不绕过举报治理与墓碑机制**：管理员同意删除后必须写入后端 `hiddenPostIds` / `deletedPostIds`，防止旧客户端同步复活帖子。
6. **测试与安全扫描必须先通过再提交**：`npm test` 全绿、`npm run test:coverage` ≥ 50%、`npm run check:secrets` 无明文密钥、`npm run security:scan` 高危告警为 0。

## 1. 项目定位

面向上线的减脂健康管理平台，v2.0.0 起采用「原生前端 + 零依赖 Node 后端」一体化架构：根 `server.js` 提供账号、会话、统一社区、订单、举报与审计；`index.html` 为共享访问链接入口（未登录时在同页显示登录视图，地址栏与分享码不变；登录后显示用户端：首页、专属计划、AI 菜谱、健康工具、统一社区「饮食 / 运动」、运动打卡与轨迹、打卡挑战、运动集市、设置及四个进阶工具分区）；`login.html` 仅保留为兼容入口；`admin.html` 为管理员纯治理台（总览、账号管理、言论举报处理、货物进度、操作日志）；`report.html` 为用户举报页。AI 拍照识别热量调用真实多模态大模型并扣 20 积分，不使用本地启发式冒充 AI。

技术栈：原生 HTML / CSS / JavaScript（IIFE + 全局命名空间），Node 内置 `http` / `crypto` / `fs` 与 `node:test`，WorkBuddy 免密钥多模态大模型 SDK，腾讯地图 JS API（可选，未配置密钥降级 SVG）。

当前版本：**v2.0.0**。功能基线以 `docs/01-需求分析.md` 为准，实际细节以代码为准；项目全貌见根目录 `README.md`，自编 AI 技能见 `skills/`，安全扫描报告见 `security/`，持续集成见 `.github/workflows/ci.yml`（已启用工作流；`.github/ci-workflow.yml` 为参考模板）。内置账号 `demo`（用户）与 `gly`（管理员）无硬编码默认口令，初始口令由 `BOOTSTRAP_PASSWORD`（≥8 位）或首次启动时一次性强随机口令提供（仅控制台输出，不入库），密码以 scrypt 哈希存储，登录后必须立即自助改密。

## 2. 目录职责

| 路径 | 职责 | 详情 |
| --- | --- | --- |
| `index.html` | 用户端单页入口与分区 DOM | 见本级规约第 3 节 |
| `login.html` / `admin.html` / `report.html` | 兼容登录入口 / 纯管理台 / 举报页 | `session-guard.js` 统一管控会话入口，业务页面不再跳转 `login.html` |
| `server.js` | 生产后端（账号 / 会话 / 统一社区 / 举报 / 订单 / 审计） | 数据落 `data/db.json`（gitignore），DB v3 |
| `assets/` | 静态资源总目录 | [子目录规约](assets/AGENTS.md) |
| `assets/js/` | 全部前端 JS 逻辑 | [子目录规约](assets/js/AGENTS.md) |
| `assets/css/` | 全部样式 | [子目录规约](assets/css/AGENTS.md) |
| `assets/images/` | 本地配图 | [子目录规约](assets/images/AGENTS.md) |
| `docs/` | 需求 / 计划 / 部署 / 架构 | [子目录规约](docs/AGENTS.md) |
| `tests/` | 前端单元测试与覆盖率 | [子目录规约](tests/AGENTS.md) |
| `review/` | 项目评审规范与评审记录 | [子目录规约](review/AGENTS.md) |
| `server/` | 可选零依赖 Node 后端（通知隔离 / 服务端数据层） | [子目录规约](server/AGENTS.md) |
| `scripts/` | 仓库维护脚本（密钥检测、安全扫描、有效行统计、静态数据生成器与源表） | [子目录规约](scripts/AGENTS.md) |
| `skills/` | 项目自编 AI 代理技能（3 个 SKILL.md + 索引） | [子目录规约](skills/AGENTS.md) |
| `security/` | 四合一安全扫描工具真实输出报告 | [子目录规约](security/AGENTS.md) |
| `.codebuddy/` | CodeBuddy AI 规则 | [子目录规约](.codebuddy/AGENTS.md) |
| `.github/` | GitHub Actions CI 配置、Issue / PR 模板 | [子目录规约](.github/AGENTS.md) |
| `README.md` | 项目全貌、目录分工、部署与使用说明 | 根目录五要素文档 |
| `CONTRIBUTING.md` | Issue / 分支 / PR 协作流程、提交前门禁与不可协商项 | 根目录协作规约 |

所有业务子目录均提供独立 `AGENTS.md`，共 **22 份**（根目录 + 21 个子目录）；`server/src/` 下 `http/`、`middleware/`、`routes/`、`security/`、`services/`、`store/` 六个末级目录各有独立规约，`server/tests/` 另有测试规约。

## 3. 开发约定

### 3.1 命名
- 全局对象统一 `window.BalanceXxx`：`BalanceApp` / `BalanceEngine` / `BalanceStore` / `BalanceData` / `BalanceBackend` / `BalanceReportClient` / `BalanceAdminConsole` / `BalanceMapTracker` / `BalanceCommunityCloud` / `BalanceCommunityForum` / `BalanceCommunityForumUI` / `BalanceCloudConfig` / `BalanceWellness` / `BalanceMarketLogistics` / `BalanceMarketCloud` / `BalanceMarketUI` / `BalanceChallengeLogic` / `BalanceChallengeUI` / `BalanceFoodAtlasData` / `BalanceWorkoutLibraryData` / `BalanceFoodAtlas` / `BalanceWorkoutLab` / `BalanceInsightsLogic` / `BalanceInsightsUI` / `BalanceAchievements` / `BalanceMealPrep` / `BalanceAdvancedUI`。
- 地图配置键为 `window.BALANCE_TMAP_KEY`，来自被 gitignore 的 `assets/js/local-config.js`，不写入公开文档或日志。
- 私有函数用 camelCase；常量用 UPPER_SNAKE（如 `RECIPE_SCHEMA_VERSION`）。
- DOM id 用语义化 camelCase（如 `recipeKcal`、`weightChart`、`diaryDate`）。

### 3.2 脚本加载顺序
`index.html` 中顺序固定，不可颠倒：

```
（head）session-guard.js → local-config.js 可选本地密钥 → 占位符兜底
workbuddy-cloud-sdk.js → cloud-config.js → data.js → engine.js → backend-client.js
→ store.js → inline-auth.js（仅 auth-gate 状态执行页内登录）→ challenge-logic.js → community-cloud.js → community-forum-logic.js
→ map-tracker.js → wellness.js → market-logistics.js → market-cloud.js → report-client.js
→ food-atlas-data.js → workout-library-data.js → food-atlas.js → workout-lab.js
→ insights-logic.js → insights-ui.js → achievements.js → meal-prep.js
→ app.js → community-forum-ui.js → challenge-ui.js → market-ui.js → coach-ui.js → advanced-ui.js
```

> 说明：`backend-client.js` 必须先于 `store.js` 提供 `BalanceBackend`，`store.js` 发帖/互动时调用其 `syncPost()` 同步服务端；`community-forum-ui.js` 覆盖 `BalanceApp` 统一社区渲染与绑定入口，`market-ui.js` / `coach-ui.js` / `food-atlas.js` / `workout-lab.js` / `insights-ui.js` / `meal-prep.js` 通过包装 `BalanceApp.goPage` 接入，均须放在 `app.js` 之后加载；`advanced-ui.js` 注入五个分区的 `.adv-subnav`。`admin.html` 单独加载 `admin-console.js`，仅使用后端 `/api/admin/*` 接口，不加载用户端健康模块。`assets/css/advanced.css` 紧跟 `style.css` 引入。静态 `*-data.js` 由 `node scripts/build-advanced-data.js` 从 `scripts/data-source/` 生成并入库，运行时不依赖构建脚本。

### 3.3 状态与持久化
- 所有个人数据走 `BalanceStore`，键格式 `{业务键}::{用户名}`，未登录归到 `guest`。
- 新增持久化字段必须同时考虑：读写方法、用户隔离、容量上限、`resetAll()` 清理、测试覆盖。
- 同一天覆盖的数据（体重）用 `filter(date !== x)` 后追加，不要直接 push。
- 版本号不要挂在数组属性上（JSON 会丢弃），用独立键持久化。

### 3.4 容错与降级
- 任何云端调用都要有 `try/catch` 与本地兜底，失败时给用户明确文案，不静默失败。
- AI 输出必须经 `parseModelJSON` + `normalizeXxx` 规整，不直接信任模型字段。
- 生成类功能（菜谱）变更后要评估：多样性、份量单位、标签与步骤是否矛盾。

### 3.5 样式
- 颜色、圆角、阴影统一用 `assets/css/style.css` 顶部的 CSS 变量；进阶工具样式放 `assets/css/advanced.css` 并复用同一套变量与 `[data-theme="dark"]` 适配。
- 首页仪表盘沿用薄荷青玻璃质感；新增卡片必须与现有视觉一致。
- 每次改样式都要做移动端响应式检查，长标签 `white-space: nowrap`，文本容器 `min-width: 0` 防溢出。

## 4. 标准工作流

1. **理解**：先读需求文档与相关模块规约，确认影响范围。
2. **实现**：最小改动；不重构无关代码。
3. **验证**：
```bash
npm test                 # 前端用例（当前 257，含 unified community / advanced-modules / extras / market / challenge / store）
npm run test:coverage    # 前端覆盖率（当前 76.0%，≥ 50%）
npm run test:server      # 后端用例（当前 63）
npm run check:secrets    # 密钥泄露检测（工作区 + git 历史，发布前必跑）
npm run security:scan    # 四合一静态安全扫描（SAST/SCA/密钥/提示词注入），同步更新 security/
npm run count:lines      # 评审口径有效代码行数统计（排除注释/空行/生成物/SDK）
node scripts/build-advanced-data.js  # 修改 scripts/data-source/ 源表后重生成静态图鉴数据
node --check assets/js/<改动文件>.js
```
   涉及 UI 变动时用 Chrome headless 截图确认无重叠/截断。
4. **同步**：把改动同步到 Git 仓库目录（部署源与仓库目录保持一致的 JS/CSS/HTML）。
5. **发布**：经用户确认后部署到现有应用；用 curl 校验线上脚本/HTML 含新逻辑。
6. **提交**：`git add` → `commit` → `push origin main`；推送失败时保留本地提交并如实报告。
7. **记忆**：把有长期价值的技术决策追加到工作区日志。

## 5. 测试要求

- 新功能必须有对应测试；纯逻辑优先单元测试，跨模块流程用集成测试。
- 集市 / 社区 / 挑战 / 教练模块带加载副作用，测试时用 `createContext({ loadExtras: true, exposeInternals: true })` 按需加载（默认不加载，避免影响既有用例）。
- 进阶工具与大型静态数据用 `createContext({ loadAdvanced: true })` 按需加载（`ADVANCED_SOURCE_ORDER`），数据完整性由 `tests/advanced-modules.test.js` 断言。
- 沙箱替身在 `tests/helpers.js`；不要为每个测试文件重复造 DOM/fetch 替身。
- 配置文件（`local-config*.js`）与自动生成的静态数据模块（`*-data.js`）不计入覆盖率统计；其正确性由构建期校验与数据完整性单测保障。
- 断言注意跨 realm：vm 沙箱里的数组/对象与测试文件不是同一原型，用 `join()` 或逐字段比较代替 `deepEqual`。
- 覆盖率只统计 `assets/js/*.js`；阈值 50%。

## 6. 评审与文档

- 代码变更参照 `review/` 下的分文件评审规范自检。
- 需求、计划、部署、架构文档保持与代码同步；行为变更必须更新 `docs/`。
- CodeBuddy 规则见 `.codebuddy/rules/`，本文件与规则冲突时以本文件为准。
- 九维课程设计评分规范见 `review/09-课程设计评分标准.md`，最新逐项评分与取证见 `review/08-综合评分与评审记录.md`。
- 新增可复用开发流程时按 `skills/AGENTS.md` 编写自编技能，并同步 `skills/README.md` 索引。
