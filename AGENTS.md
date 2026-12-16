# balance 减脂健康管理平台 · 项目规约

> 本文件是 AI 代理在本项目中的行为契约。所有代理在本目录及子目录工作时必须遵守。
> 子目录若有自己的 `AGENTS.md`，以子目录规约优先；冲突时以本文件的「不可协商项」为准。

## 0. 不可协商项

1. **不改动 `workbuddy-cloud-sdk.js`**：这是压缩产物，升级只能整体替换。
2. **不把密钥写进公开文档或日志**：高德 Key、安全密钥、publishableKey 只在配置/HTML 中维护；文档里用占位符。
3. **不引入运行时依赖 / 构建步骤**：项目必须保持双击 `index.html` 即可运行。
4. **不直接发布到线上**：任何线上覆盖都必须先运行测试，再经用户确认。
5. **不删除用户数据**：localStorage 数据按用户隔离，清理逻辑只能由用户显式触发。
6. **测试必须先通过再提交**：`npm test` 全绿、`npm run test:coverage` ≥ 50%。

## 1. 项目定位

纯静态、零依赖的减脂健康管理平台。七个功能模块：首页今日总览、专属计划、AI 菜谱、健康工具（饮水/收藏/购物清单/周报）、饮食社区、运动打卡（含地图轨迹）、运动社区。

技术栈：原生 HTML / CSS / JavaScript（IIFE + 全局命名空间），Node 内置测试工具，WorkBuddy 云服务（LLM / Vision / DB），高德地图 JS API 2.0。

## 2. 目录职责

| 路径 | 职责 | 详情 |
| --- | --- | --- |
| `index.html` | 单页入口与六分区 DOM | 见本级规约第 3 节 |
| `assets/js/` | 全部 JS 逻辑 | [子目录规约](assets/js/AGENTS.md) |
| `assets/css/` | 全部样式 | [子目录规约](assets/css/AGENTS.md) |
| `assets/images/` | 本地配图 | [子目录规约](assets/images/AGENTS.md) |
| `docs/` | 需求 / 计划 / 部署 / 架构 | [子目录规约](docs/AGENTS.md) |
| `tests/` | 单元测试与覆盖率 | [子目录规约](tests/AGENTS.md) |
| `review/` | 项目评审规范 | [子目录规约](review/AGENTS.md) |
| `.codebuddy/` | CodeBuddy AI 规则 | [子目录规约](.codebuddy/AGENTS.md) |

## 3. 开发约定

### 3.1 命名
- 全局对象统一 `window.BalanceXxx`：`BalanceApp` / `BalanceEngine` / `BalanceStore` / `BalanceData` / `BalanceMapTracker` / `BalanceCommunityCloud` / `BalanceCloudConfig`。
- 私有函数用 camelCase；常量用 UPPER_SNAKE（如 `RECIPE_SCHEMA_VERSION`）。
- DOM id 用语义化 camelCase（如 `recipeKcal`、`weightChart`、`diaryDate`）。

### 3.2 脚本加载顺序
`index.html` 中顺序固定，不可颠倒：

```
workbuddy-cloud-sdk.js → cloud-config.js → data.js → engine.js
→ store.js → community-cloud.js → map-tracker.js → wellness.js → app.js
```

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
- 颜色、圆角、阴影统一用 `assets/css/style.css` 顶部的 CSS 变量。
- 首页仪表盘沿用薄荷青玻璃质感；新增卡片必须与现有视觉一致。
- 每次改样式都要做移动端响应式检查。

## 4. 标准工作流

1. **理解**：先读需求文档与相关模块规约，确认影响范围。
2. **实现**：最小改动；不重构无关代码。
3. **验证**：
   ```bash
   npm test
   npm run test:coverage
   node --check assets/js/<改动文件>.js
   ```
   涉及 UI 变动时用 Chrome headless 截图确认无重叠/截断。
4. **同步**：把改动同步到 Git 仓库目录（部署源与仓库目录保持一致的 JS/CSS/HTML）。
5. **发布**：经用户确认后部署到现有应用；用 curl 校验线上脚本/HTML 含新逻辑。
6. **提交**：`git add` → `commit` → `push origin main`；推送失败时保留本地提交并如实报告。
7. **记忆**：把有长期价值的技术决策追加到工作区日志。

## 5. 测试要求

- 新功能必须有对应测试；纯逻辑优先单元测试，跨模块流程用集成测试。
- 沙箱替身在 `tests/helpers.js`；不要为每个测试文件重复造 DOM/fetch 替身。
- 断言注意跨 realm：vm 沙箱里的数组/对象与测试文件不是同一原型，用 `join()` 或逐字段比较代替 `deepEqual`。
- 覆盖率只统计 `assets/js/*.js`；阈值 50%。

## 6. 评审与文档

- 代码变更参照 `review/` 下的分文件评审规范自检。
- 需求、计划、部署、架构文档保持与代码同步；行为变更必须更新 `docs/`。
- CodeBuddy 规则见 `.codebuddy/rules/`，本文件与规则冲突时以本文件为准。
