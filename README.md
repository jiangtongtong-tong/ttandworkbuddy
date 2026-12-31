# balance · 减脂健康管理平台

> 对应仓库 `jiangtongtong-tong/ttandworkbuddy`；`package.json` 名称 `balance-fat-loss-platform`，当前版本 **v2.0.0**。

一个面向真实上线的减脂健康管理平台：**原生 HTML / CSS / JavaScript 前端 + 零第三方依赖 Node.js 后端**，无需 `npm install`、无需构建步骤。账号、统一社区、举报治理、订单发货、操作日志均由服务端 `server.js` 统一提供；AI 拍照识别热量调用真实多模态大模型并扣减站内积分。项目附带可复用的自编 AI 代理技能（`skills/`）与已启用的 GitHub Actions CI。

## 1. 核心能力与 v2.0.0 变化

- **共享入口页内登录与角色分流**：未登录时直接在共享访问链接当前页显示登录视图（左侧仅 Logo 与一句标语「吃明白，动起来，坚持得更轻松」），不跳转 `login.html`、地址栏与 `?sharecode=...` 始终不变；普通用户原地重载进入用户端，管理员进入纯治理台 `admin.html`（`login.html` 仅作兼容入口保留）。不再有 WorkBuddy 登录提示、一键演示登录、演示账号提示或服务器连接状态条。
- **账号与密码安全**：服务端采用 `scrypt$<16 字节随机盐>$<64 字节派生值>` 单向哈希与 `crypto.timingSafeEqual` 比对；启动时自动迁移历史明文密码并强制轮换仍在使用旧弱口令的内置账号；管理员界面看不到任何明文密码。内置账号 `demo`（普通用户）与 `gly`（管理员）**不设硬编码默认口令**：启动时由 `BOOTSTRAP_PASSWORD`（≥8 位）设定，未设置则各自生成一次性强随机口令并在控制台打印一次（不入库、不写日志），登录后须立即通过 `POST /api/account/password` 自助改密。
- **统一社区（饮食 + 运动合并）**：原先的饮食社区与运动社区合并为单一 `community`，以 `category: '饮食' | '运动'` 区分；后端数据库升级到 `version: 3`，启动时自动把历史 `sportPosts` 合并入 `posts`，前端同步迁移本地旧键。图片完全可选，已移除 AI 真人示例图与社区「我的收藏」。
- **成熟举报与治理闭环**：用户可在社区卡片或 `report.html` 填写原因举报；管理员在 `admin.html` 处理举报，同意删除后后端写入墓碑（`hiddenPostIds` / `deletedPostIds`），用户端帖子随之消失且不会因旧客户端同步而复活。
- **纯管理台**：管理员只看到治理界面，没有减肥/健康内容，包含五个模块：工作台总览、账号管理、言论举报处理、货物进度（发货与单号）、操作日志。
- **真实多模态 AI 识别热量**：`community-cloud.js` 提供免密钥大模型 SDK 实例，`app.js` 以 `image_url` + `chat.completions.create({ stream: true })` 识别食物与热量；识别成功静默扣 20 站内积分（界面不显示登录或扣积分提醒），AI 不可用时明确提示「AI 能力暂不可用，请稍后重试」，不使用本地启发式冒充 AI。
- **健康管理工具**：BMR / TDEE 与宏量营养配额、饮食日记与克数换算、运动打卡与轨迹、饮水、购物清单、每周报告、打卡挑战、运动集市（站内结算、优惠券、积分与分包裹物流）、食物营养图鉴（361 条 / 11 类）、训练动作库与 2–16 周周期化计划（215 个动作 / 10 类）、数据洞察与成就等级（55 枚徽章 / 10 级）。
- **分享码代理兼容**：自定义令牌头 `x-balance-token` 避免分享码代理改写 `Authorization`；请求候选自适应尝试分享码路径、Cookie、referrer 与简单请求降级，消除 404 / 405 导致的「后端不可用」。

## 2. 目录结构与分工

```text
.
├── index.html                    # 共享访问链接入口：页内登录视图 + 用户端单页应用，固定脚本加载顺序
├── login.html                    # 兼容入口登录 / 注册页（左侧仅 Logo + 标语，主流程不再跳转）
├── admin.html                    # 管理员纯治理台（无健康内容）
├── report.html                   # 用户举报页（填写原因并生成回执）
├── server.js                     # 零依赖 Node 后端：账号 / 会话 / 统一社区 / 订单 / 举报 / 审计
├── assets/
│   ├── css/
│   │   ├── style.css             # 设计令牌、全站基础样式与响应式
│   │   ├── advanced.css          # 进阶工具样式与深色主题
│   │   ├── inline-auth.css       # 共享入口页内登录视图样式与 auth-gate 门控
│   │   └── admin.css             # 纯管理台独立样式
│   ├── images/                   # 轻食、运动场景与集市商品实拍图（无 AI 真人图）
│   └── js/                       # 浏览器 IIFE 模块（window.BalanceXxx）
│       ├── session-guard.js      # 令牌三处恢复 / 陈旧会话清理 / 分享码保持
│       ├── inline-auth.js        # 共享入口页内登录与注册，成功后原地重载
│       ├── backend-client.js     # BalanceBackend：令牌、请求候选、状态同步
│       ├── report-client.js      # 举报提交客户端
│       ├── admin-console.js      # 管理员五模块治理台
│       ├── workbuddy-cloud-sdk.js # 本地打包的云服务 SDK（第三方产物，勿手改）
│       ├── cloud-config.js / local-config.example.js  # 公开配置 / 地图密钥模板
│       ├── data.js / engine.js / store.js             # 种子数据 / 规则引擎 / 本地存储
│       ├── app.js / community-forum-logic.js / community-forum-ui.js
│       ├── community-cloud.js    # 多模态 AI SDK 实例（不再承载账号认证）
│       ├── challenge-logic.js / challenge-ui.js       # 打卡挑战
│       ├── map-tracker.js / wellness.js / coach-ui.js # 地图轨迹 / 健康工具 / AI 教练
│       ├── market-logistics.js / market-cloud.js / market-ui.js # 集市交易与物流
│       ├── food-atlas.js / workout-lab.js
│       ├── insights-logic.js / insights-ui.js / achievements.js / meal-prep.js
│       └── advanced-ui.js        # 进阶工具统一子导航
├── scripts/
│   ├── check-secrets.js          # 工作区与 git 历史密钥泄露检测（单次 cat-file --batch）
│   ├── count-effective-lines.js  # 评审口径有效代码行数统计
│   ├── security-scan.js          # 零依赖四合一静态安全扫描器（SAST/SCA/密钥/提示词注入）
│   ├── backup-live-data.js       # 线上 data/db.json 全量业务视图与静态资源 SHA-256 定时备份
│   ├── build-advanced-data.js    # 离线知识库构建与数据自洽校验
│   └── data-source/              # 人工整理的 foods.js（361 条）/ exercises.js（215 条）源表
├── server/                       # 可选模块化 Node 后端（线上实际入口为根 server.js）
│   └── src/, tests/              # 分层实现与单元测试；src 下 6 个末级目录各有独立 AGENTS.md
├── tests/                        # 前端 257 项单元测试、沙箱替身与 V8 行覆盖率脚本
├── docs/                         # 需求分析、开发计划、部署步骤、架构选型、密钥轮换指南
├── review/                       # 分文件评审规范（01–09）与总纲 README.md
├── skills/                       # 项目自编 AI 代理技能（SKILL.md 规范）
├── security/                     # 安全扫描工具真实输出报告
├── .codebuddy/rules/             # CodeBuddy 规则（7 个 .mdc）
├── .github/                      # CI 工作流 + ISSUE_TEMPLATE/ 与 pull_request_template.md
├── CONTRIBUTING.md               # Issue / 分支 / PR 协作流程与提交前门禁
└── AGENTS.md                     # 根目录 AI 代理规约与脚本加载顺序（共 22 份规约）
```

## 3. 运行环境与部署

### 3.1 启动完整平台（推荐）

要求 **Node.js >= 18**，零第三方依赖：

```bash
npm start                 # 启动 server.js，默认端口 3000（可通过 PORT 覆盖）
# 浏览器访问 http://127.0.0.1:3000/
```

`server.js` 同时提供静态文件与 `/api/*` 接口，首次启动自动创建 `data/db.json`（已由 `.gitignore` 排除，不入库）。数据持久化到该文件，密码以 `scrypt$` 哈希保存；启动时自动执行数据库 v2 → v3 迁移与明文密码迁移，并清理已下线的静态资源。

主要接口：`/api/health`、`/api/register`、`/api/login`、`/api/logout`、`/api/me`、`/api/state`、`/api/sync`、`/api/posts`、`/api/orders`、`/api/reports`、`/api/reports/mine`、`/api/admin/pulse`、`/api/admin/overview`、`/api/admin/ship`、`/api/admin/order`、`/api/admin/report`、`/api/admin/post`、`/api/admin/account`。所有写接口校验令牌与角色权限。

### 3.2 纯静态离线浏览（受限）

直接打开 `index.html` 可浏览计划、图鉴、训练、洞察等纯计算模块；登录、社区同步、举报治理与 AI 识别需要连接 `server.js`。可选地图密钥：复制 `assets/js/local-config.example.js` 为 `assets/js/local-config.js` 填入腾讯地图 Key（已被 `.gitignore` 排除，禁止入库）；未配置时自动降级为内置 SVG 路线示意图。

### 3.3 可选模块化后端

```bash
npm run server:modular  # 启动 server/src/main.js
npm run test:server     # 运行后端 63 项单元测试
```

### 3.4 验证与安全检查

```bash
npm test                # 前端 257 项单元测试
npm run test:coverage   # V8 行覆盖率报告（当前 76.0%，阈值 50%）
npm run test:server     # 后端 63 项单元测试
npm run check:secrets   # 工作区 + git 历史密钥泄露检测
npm run security:scan   # 生成 SAST/SCA/密钥/提示词注入四项扫描报告
npm run count:lines     # 按评审口径统计有效代码行数（当前 27772 行）
```

CI 工作流 `.github/workflows/ci.yml` 已启用（push / PR 到 main 时在 Node 18/20 矩阵执行语法检查、前后端测试、覆盖率 50% 门禁与 Artifact 上传、密钥检测、四合一安全扫描、有效行统计，不执行 `npm install`）；`.github/ci-workflow.yml` 保留为参考模板。

## 4. 使用流程

1. 打开共享访问链接（如 `https://balance-health-hub.app.workbuddy.host/?sharecode=QQ2YNYZ23S`），未登录时在当前页显示登录视图且地址栏不变；使用首次启动时输出的 `demo` 一次性口令进入用户端，或用 `gly` 一次性口令进入管理台（也可通过 `BOOTSTRAP_PASSWORD` 统一指定初始口令）。新用户可自行注册（服务端 scrypt 加密保存密码）。
2. **用户端**：进入「专属计划」生成热量与营养配额 → 在「食物图鉴」或「AI 拍照识别」记录饮食（识别成功扣 20 积分）→ 在「运动打卡」记录训练并可分享到社区 → 在「社区」按「全部 / 🥗 饮食 / 🏃 运动」浏览与发帖（图片可选）→ 在「运动集市」领券下单并查看物流与售后 → 在「举报」页对违规发言提交原因。
3. **管理台（仅管理员）**：工作台总览 → 账号管理（禁用 / 改角色 / 重置密码）→ 言论举报处理（同意删除后用户端帖子消失）→ 货物进度（发货填写单号）→ 操作日志。
4. 在「数据洞察」查看趋势图、健康评分、异常识别与成就徽章，导出 CSV 或周报。

## 5. 技术栈与工程说明

| 层面 | 选型 | 理由 |
| --- | --- | --- |
| 前端 | 原生 HTML / CSS / JavaScript（IIFE + `window.BalanceXxx`） | 零构建、核心功能零外部依赖，无第三方框架与打包器 |
| 样式 | `style.css` + `advanced.css` + `admin.css` + CSS 变量 | 用户端与治理台视觉隔离，统一设计令牌与响应式 |
| 图表 | 手写内联 SVG | 不引入第三方图表库，离线可用、体积可控 |
| 后端 | Node 内置 `http` / `crypto` / `fs` | 零依赖、scrypt 密码哈希、JSON 持久化、统一鉴权与审计 |
| 数据 | 纯逻辑计算 + 校验后入库的离线知识库 | 361 食物 / 215 动作由 `scripts/build-advanced-data.js` 校验唯一 ID 与营养自洽后生成，运行时零构建 |
| AI | WorkBuddy 免密钥多模态大模型 SDK | 真实 `image_url` 视觉识别，失败明确降级不外露假结果 |
| 测试 | Node 内置 `node:test` + `node:vm` 沙箱 | 零测试框架依赖；V8 原生覆盖率按行并集统计 |
| 安全 | 自研四合一静态扫描 + 密钥形态扫描 | SAST / SCA / 密钥 / 提示词注入，工作区 + git 历史全覆盖 |

**注意事项**

- 任何真实密钥均不得提交到仓库；历史密钥处置见 `docs/05-密钥轮换指南.md`。
- `data/db.json`、`backups/` 与 `assets/js/local-config.js` 均由 `.gitignore` 排除，仅本地存在。
- 生产部署应通过 `BOOTSTRAP_PASSWORD`（≥8 位，弱于 8 位服务拒绝启动）指定首次建档口令，未设置时服务启动时为 `demo` / `gly` 各自生成一次性强随机口令（仅控制台输出一次，不入库、不写日志），登录后立即通过 `POST /api/account/password` 改为自己的强密码；`BALANCE_ADMIN_PASS_FILE=<凭据文件> npm run backup:data` 输出含 SHA-256 清单的全量数据快照，已配置每日自动备份。
- 离线知识库模块 `*-data.js` 与第三方 SDK `workbuddy-cloud-sdk.js` 属于生成物/第三方产物，评审有效代码行数统计时排除。
- 提交前请运行 `npm test`、`npm run test:coverage`、`npm run check:secrets` 与 `npm run security:scan`；AI 代理规约见 `AGENTS.md`，CodeBuddy 规则见 `.codebuddy/rules/`。

## 6. 文档与许可

- [需求分析](docs/01-需求分析.md) · [开发计划](docs/02-开发计划.md) · [运行环境及部署步骤](docs/03-运行环境及部署步骤.md) · [项目架构及技术选型](docs/04-项目架构及技术选型.md) · [密钥轮换指南](docs/05-密钥轮换指南.md)
- [评审规范总纲](review/README.md) · [综合评分记录](review/08-综合评分与评审记录.md) · [安全扫描报告](security/scan-report.md) · [自编技能索引](skills/README.md) · [贡献指南](CONTRIBUTING.md)

本项目用于《软件工程课程设计》演示与学习，无第三方运行时依赖，可自由查阅与复用；图片与示例内容为项目自有素材。
