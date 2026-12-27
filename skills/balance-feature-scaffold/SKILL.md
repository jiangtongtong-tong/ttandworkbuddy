---
name: balance-feature-scaffold
description: 在 balance 纯静态减脂平台中新增一个纯逻辑 JS 模块（计算、校验、筛选、预测、计划生成等），同步生成单元测试、注册脚本加载顺序、按需接入 UI 与文档规约。当用户说「新增一个 XX 模块」「加个 XX 计算工具」「按项目规范建个新模块」时触发。
version: 1.2.0
author: balance-project
tags: [scaffold, iife, unit-test, static-spa, codebuddy]
applies_to:
  - assets/js/*.js
  - index.html
  - tests/*.test.js
  - AGENTS.md
metadata:
  project: balance-fat-loss-platform
  zero-build: true
  requires-node: ">=18"
---

# balance 纯逻辑模块脚手架

## 1. 触发条件与边界

**适用**：新增与 DOM 无关或可分离出纯函数层的业务模块，例如营养计算、训练计划、数据洞察、挑战判定、优惠结算。

**不适用**：
- 仅修改样式或文案 → 走 `.codebuddy/rules/css-ui.mdc`。
- 仅补静态数据 → 使用 `balance-data-pipeline` 技能。
- 需要服务端持久化或通知隔离 → 评估 `server/` 后端路径，不要往浏览器 IIFE 里塞敏感密钥。

## 2. 输入契约

执行前先确认 4 项，缺失则向用户澄清，不猜测：

1. 模块职责一句话与输入/输出数据结构。
2. 是否独立页面分区，还是作为既有页面的增强（包装 `BalanceApp.goPage`）。
3. 是否需要按用户持久化（若需要，必须走 `BalanceStore`，键名 `{业务键}::{用户名}`，并纳入 `exportData` / `importData` / `resetAll()`）。
4. 是否依赖云端或高德地图（必须有 `try/catch` 与本地降级，`file://` 下不得挂起）。

## 3. 决策分支

```text
是否有 UI？
├─ 否（纯逻辑）→ 只建 assets/js/<name>.js + tests/<name>.test.js
└─ 是 → 是否独立页面分区？
    ├─ 是 → index.html 增加 <section id="..."> + 导航/入口 + <script>，并在模块末尾包装 goPage 渲染
    └─ 否 → 仅包装 BalanceApp.goPage 或由既有渲染入口调用，不占顶部导航

是否需要大量结构化数据？
├─ 是（>50 条）→ 先走 balance-data-pipeline 生成 *-data.js，运行时零构建
└─ 否 → 常量内联在模块顶部

是否引入新全局对象？
└─ 必须形如 window.BalanceXxx，且暴露纯函数供 tests/helpers.js 注入
```

## 4. 分步执行

### 步骤 1：建立 IIFE 模块

在 `assets/js/<name>.js` 中严格使用 `(function (global) { 'use strict'; ... })(window);`。

- 顶部放纯函数，底部放 UI 与事件委托，二者之间用 `// ---------- UI ----------` 分隔。
- 所有 DOM 查询集中在 `bind()` / `render()`，纯函数不得访问 `document`、`localStorage`、`fetch`。
- 渲染用户生成内容一律 `escapeHtml()`；列表点击用事件委托，避免重渲染后监听丢失。
- 文案长文本容器加 `min-width:0; overflow:hidden; text-overflow:ellipsis; overflow-wrap:anywhere`。
- 导出：`global.BalanceXxx = { /* 纯函数 */, state, render, bind };`。

### 步骤 2：注册加载顺序

在 `index.html` 的脚本区按依赖插入：

- 纯逻辑 / 数据模块排在 `app.js` 之前；
- 覆盖渲染入口或包装 `goPage` 的 UI 模块排在 `app.js` 之后；
- 固定顺序以根目录 `AGENTS.md` §3.2 为唯一事实来源，改动后同步 `tests/helpers.js` 的 `ADVANCED_SOURCE_ORDER` / `EXTRA_SOURCE_ORDER` 与 `docs/04-项目架构及技术选型.md`。

### 步骤 3：写单元测试

在 `tests/<name>.test.js` 使用 `createContext({ loadAdvanced: true, loadExtras: true, exposeInternals: true })`（见 `tests/helpers.js`）：

- 每个纯函数至少 1 组正常值 + 1 组边界值（空输入、极值、非法值）；
- 有 UI 时至少 1 项渲染断言与 1 项事件委托断言；
- 禁止 `assert true` 占位；禁止测试文件之间共享可变状态。
- 若新增 `*-data.js` 生成物，在 `tests/coverage-report.js` 的 `isSkipped` 中排除，并在数据完整性测试中校验条数与字段自洽。

### 步骤 4：接入文档与规约

同步更新：`AGENTS.md`（模块表 + 全局对象 + 加载顺序）、`assets/js/AGENTS.md`（文件职责表）、`docs/01`（功能需求）、`docs/02`（里程碑）、`docs/04`（架构表）、`.codebuddy/rules/js-module.mdc`、`tests/AGENTS.md`。

文档描述的模块、路径、命令必须与代码逐项一致；发现旧文档残留版本或旧数字一并修正。

## 5. 校验门禁（全部通过才算完成）

```bash
node --check assets/js/<name>.js
npm test                 # 全绿，含新用例
npm run test:coverage    # ≥ 50%，不因新增模块明显回落
npm run check:secrets    # 无密钥泄露
npm run count:lines      # 记录有效代码行变化
```

UI 改动另需桌面 1440 与移动 390 走查：0 控制台报错、0 横向溢出、0 破图；`file://` 与 HTTP 两种打开方式各验一次。

## 6. 反模式（直接驳回）

- 用脚本批量生成同质化注释或重复代码块凑行数。
- 在模块顶部写 `const $ = document.querySelector.bind(document)` 之外的隐式全局假设，导致沙箱测试启动崩溃。
- 直接把高德 Key、云密钥或用户密码写进 `assets/js/`。
- 未登录或 `store.getPlan()` 返回 `null` 时直接访问属性（必须先做空值兜底）。
- 只改 `index.html` 不改 `tests/helpers.js`，导致浏览器可用但测试环境找不到模块。
