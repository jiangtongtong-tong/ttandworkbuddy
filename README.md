# balance · 减脂健康管理平台

> 对应仓库 `ttandworkbuddy`；`package.json` 名称 `balance-fat-loss-platform`，当前版本 **v1.10.1**。

一个**零构建、零运行时依赖**的纯静态减脂健康管理平台：双击 `index.html` 即可在浏览器完整运行，包含计划、饮食、运动、社区、集市与数据洞察等 14 个页面分区。另附一个可选的零依赖 Node 后端（`server/`），以及一套可复用的自编 AI 代理技能（`skills/`）。

## 1. 它解决什么问题

减脂过程中需要同时管理「吃、动、买、坚持、复盘」五件事，常见工具往往把数据锁在不同 App 里。balance 把这些环节收敛到一个单页应用：

- **计划与配额**：依据身高、体重、年龄、性别、活动量与减脂目标计算 BMR / TDEE、热量与三大宏量营养配额，生成专属饮食与运动计划（`engine.js`）。
- **饮食记录与 AI 菜谱**：记录每日餐次、按克数换算营养，结合离线 361 种食物图鉴检索与替代推荐；支持拍照/文字生成菜谱（云 LLM，未配置密钥时可用本地示例）。
- **运动打卡与轨迹**：记录有氧与力量训练、计算消耗，支持高德地图轨迹（GCJ-02 坐标、不采集真实定位；无密钥自动降级为内置 SVG 站点路线图）。
- **社区**：饮食社区与运动社区均为小红书式图文瀑布流 + 论坛列表双形态，支持多图轮播、楼中楼评论、话题筛选、点赞收藏、草稿恢复与笔记发布。
- **打卡挑战**：独立挑战中心，含 6 个内置挑战、28 天足迹、5 周日历、连续天数、达标判定、同路人排行与自定义挑战。
- **运动集市**：12 件实拍商品、搜索筛选、购物车勾选、7 张优惠券与领券中心、积分抵扣、30 分钟支付倒计时、支付方式与分期、订单状态机、分包裹物流时间轴、异常件催派、售后申请与地图路线。
- **进阶工具**：食物营养图鉴（361 条 / 11 类）、训练动作库与 2–16 周周期化计划（215 个动作 / 10 类）、数据洞察（内联 SVG 趋势/占比/雷达图、健康评分、CSV 与周报导出、55 枚成就徽章与 10 级经验）、周备餐与分区购物清单。
- **健康工具与设置**：饮水、收藏、购物清单、每周报告、账号导出/导入/重置、深色主题、可选云同步。

## 2. 目录结构与分工

```text
.
├── index.html                    # 单页应用入口，14 个页面分区与固定脚本加载顺序
├── assets/
│   ├── css/
│   │   ├── style.css             # 设计令牌、全站基础样式与响应式
│   │   └── advanced.css          # 进阶工具（图鉴/训练/洞察/备餐/成就）样式与深色主题
│   ├── images/                   # 轻食、运动场景与集市商品实拍图
│   └── js/                       # 全部浏览器 IIFE 模块（window.BalanceXxx）
│       ├── workbuddy-cloud-sdk.js # 本地打包的云服务 SDK（第三方产物，勿手改）
│       ├── cloud-config.js / local-config.example.js  # 公开配置 / 高德密钥模板
│       ├── data.js / engine.js / store.js             # 示例数据 / 规则引擎 / 账号与持久化
│       ├── app.js                                     # 主控与页面渲染绑定
│       ├── food-atlas-data.js / workout-library-data.js # 构建期校验生成的离线知识库
│       ├── food-atlas.js / workout-lab.js             # 食物图鉴 / 训练动作与周期化
│       ├── insights-logic.js / insights-ui.js / achievements.js # 数据洞察与成就等级
│       ├── meal-prep.js / advanced-ui.js              # 周备餐 / 五分区统一子导航
│       ├── challenge-logic.js / challenge-ui.js       # 打卡挑战纯逻辑与独立页面
│       ├── community-cloud.js / community-forum-logic.js / community-forum-ui.js
│       ├── map-tracker.js / wellness.js / coach-ui.js # 地图轨迹 / 健康工具 / AI 教练
│       ├── market-logistics.js / market-cloud.js / market-ui.js # 集市交易与物流
│       └── demo-account.js           # 演示账户近 14 天数据生成器与一键载入
├── scripts/
│   ├── check-secrets.js          # 工作区与 git 历史密钥泄露检测
│   ├── count-effective-lines.js  # 评审口径有效代码行数统计
│   ├── security-scan.js          # 零依赖四合一静态安全扫描器（SAST/SCA/密钥/提示词注入）
│   ├── build-advanced-data.js    # 离线知识库构建与数据自洽校验
│   └── data-source/              # 人工整理的 foods.js（361 条）/ exercises.js（215 条）源表
├── server/                       # 可选零依赖 Node 后端（通知隔离、服务端数据层、HTTP API）
│   └── src/, tests/              # 后端实现与 60 项单元测试，见 server/AGENTS.md
├── tests/                        # 前端 257 项单元测试、沙箱替身与 V8 行覆盖率脚本
├── docs/                         # 需求分析、开发计划、部署步骤、架构选型、密钥轮换指南
├── review/                       # 分文件评审规范（01–09）与总纲 README.md
├── skills/                       # 项目自编 AI 代理技能（SKILL.md 规范）
├── security/                     # 安全扫描工具真实输出报告
├── .codebuddy/rules/             # CodeBuddy 规则（7 个 .mdc）
├── .github/workflows/ci.yml       # 已启用的 GitHub Actions CI 工作流
├── .github/ci-workflow.yml        # CI 工作流参考模板（历史留档）
└── AGENTS.md                     # 根目录 AI 代理规约与脚本加载顺序
```

## 3. 运行环境与部署

### 3.1 直接打开（推荐，最快）

无需安装任何依赖，无需构建：

- 双击 `index.html`，或用浏览器打开 `file:///.../index.html`。
- 推荐 Chrome / Edge 最新版。数据默认保存在浏览器 `localStorage`，按用户名隔离。
- `file://` 下云端请求会自动降级为本地演示数据（6 秒超时保护），核心功能全部可用；要启用云 LLM、云社区同步与高德地图轨迹，请使用本地 HTTP 服务并配置密钥。

### 3.2 本地 HTTP 服务（启用完整能力）

要求 **Node.js >= 18**（仅用于起静态服务、跑测试与可选后端；前端本身不需要 Node）。

```bash
# 任选其一启动静态站点
npx --yes serve . -l 8080
python -m http.server 8080

# 浏览器访问
http://127.0.0.1:8080/
```

可选高德地图 Key：复制 `assets/js/local-config.example.js` 为 `assets/js/local-config.js`，填入 Key（该文件已被 `.gitignore` 排除，禁止入库）。不配置时自动降级为 SVG 示意路线，不影响其他功能。

### 3.3 可选 Node 后端

```bash
npm run server          # 启动 server/src/main.js，默认监听本地端口
npm run test:server     # 运行后端 60 项单元测试
```

### 3.4 验证与安全检查

```bash
npm test                # 前端 257 项单元测试
npm run test:coverage   # V8 行覆盖率报告（当前 76.1%，阈值 50%）
npm run check:secrets   # 工作区 + git 历史密钥泄露检测
npm run security:scan   # 生成 SAST/SCA/密钥/提示词注入四项扫描报告
npm run count:lines     # 按评审口径统计有效代码行数
```

CI 工作流 `.github/workflows/ci.yml` 已启用（push / PR 到 main 时在 Node 18/20 矩阵执行语法检查、前后端测试、覆盖率 50% 门禁与 Artifact 上传、密钥检测、四合一安全扫描、有效行统计，不执行 `npm install`）；`.github/ci-workflow.yml` 保留为参考模板。

## 4. 使用示例

1. **快速体验全站数据**：点击右上角「登录」→「一键进入演示账户（含近 14 天数据）」，或到「设置 → 演示体验」直接载入。演示账户 `demo` / `demo123456` 预置最近 14 天（含近 7 天）的饮食日记、运动打卡、饮水、体重围度、挑战记录、8 篇自发社区笔记与 3 笔集市订单物流；再次点击可重置，与其他账号完全隔离。
2. 也可点击右上角「登录」，注册本地账号（数据按用户隔离，支持导出/导入）。
3. 进入「专属计划」填写身体数据，得到热量与宏量营养配额。
4. 在「食物图鉴」检索食物、按克数换算并「记入今日饮食」；或在「周备餐」生成 3/5/7 天计划并一键写入购物清单。
5. 进入「运动打卡」记录训练；在「训练计划」按器械与伤病禁忌生成 2–16 周周期化计划。
6. 在「饮食社区 / 运动社区」浏览图文笔记、参与话题、发布自己的记录；在「打卡挑战」开启 28 天挑战。
7. 在「运动集市」勾选商品、领券、下单、模拟支付并查看分包裹物流与售后入口。
8. 在「数据洞察」查看趋势图、健康评分、异常识别与成就徽章，导出 CSV 或周报。

## 5. 技术栈与工程说明

| 层面 | 选型 | 理由 |
| --- | --- | --- |
| 前端 | 原生 HTML / CSS / JavaScript（IIFE + `window.BalanceXxx`） | 零构建、核心功能零外部依赖，双击即可运行，天然兼容 `file://`（`index.html` 仅含一个可选统计外链，离线时自动忽略） |
| 样式 | `style.css` + `advanced.css` + CSS 变量 | 统一薄荷青设计令牌，进阶模块独立承载，减少主样式体积 |
| 图表 | 手写内联 SVG | 不引入第三方图表库，离线可用、体积可控 |
| 数据 | 纯逻辑计算 + 校验后入库的离线知识库 | 361 食物 / 215 动作由 `scripts/build-advanced-data.js` 校验唯一 ID、分类与宏量自洽后生成，运行时零构建 |
| 测试 | Node 内置 `node:test` + `node:vm` 沙箱 | 零测试框架依赖；V8 原生覆盖率按行并集统计 |
| 后端（可选） | Node 内置 `http` / `crypto` / `fs` | 仅补齐纯静态架构做不到的通知隔离与服务端数据层 |
| 云服务（可选） | WorkBuddy 云 SDK（LLM / Vision / DB） | 拍照识别与云同步，失败均有本地降级 |

**注意事项**

- 高德 Key 与任何真实密钥均不得提交到仓库；详见 `docs/05-密钥轮换指南.md`。
- 地图轨迹仅使用预设站点坐标做演示，不采集、不上传真实用户位置。
- 离线知识库模块 `*-data.js` 与第三方 SDK `workbuddy-cloud-sdk.js` 属于生成物/第三方产物，评审有效代码行数统计时排除。
- 提交前请运行 `npm test`、`npm run test:coverage`、`npm run check:secrets`；AI 代理规约见 `AGENTS.md`，CodeBuddy 规则见 `.codebuddy/rules/`。

## 6. 文档与许可

- [需求分析](docs/01-需求分析.md) · [开发计划](docs/02-开发计划.md) · [运行环境及部署步骤](docs/03-运行环境及部署步骤.md) · [项目架构及技术选型](docs/04-项目架构及技术选型.md) · [密钥轮换指南](docs/05-密钥轮换指南.md)
- [评审规范总纲](review/README.md) · [综合评分记录](review/08-综合评分与评审记录.md) · [安全扫描报告](security/scan-report.md) · [自编技能索引](skills/README.md)

本项目用于《软件工程课程设计》演示与学习，无第三方运行时依赖，可自由查阅与复用；图片与示例内容为项目自有素材。
