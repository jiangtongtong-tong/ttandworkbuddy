# scripts 模块规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录存放仓库维护脚本与离线知识库人工源表（Node 内置模块，零第三方依赖）。

## 1. 文件职责

| 文件 | 职责 | 调用方式 |
| --- | --- | --- |
| `check-secrets.js` | 扫描工作区与 git 历史中的疑似明文密钥（32 位十六进制高德 Key / `wbpk_` 长串） | `npm run check:secrets`；支持 `--workspace` / `--history` |
| `data-source/foods.js` | 人工整理的 361 条常见食物营养源表（11 类） | 由 `build-advanced-data.js` 读取 |
| `data-source/exercises.js` | 人工整理的 215 个训练动作源表（10 类） | 由 `build-advanced-data.js` 读取 |
| `build-advanced-data.js` | 校验源表并生成 `assets/js/food-atlas-data.js` 与 `workout-library-data.js` | `node scripts/build-advanced-data.js` |

## 2. 编写约定

- 仅用 Node 内置模块（`node:fs` / `node:path` / `node:child_process` 等），禁止引入运行时依赖，保持零构建。
- 文件头注释写明：目的、设计原则、用法与退出码约定。
- 检测规则识别「密钥形态」而非硬编码具体旧 Key 值：脚本本身不得成为新的泄露点。
- 白名单收窄到最小：`WBPK_ALLOWED` 仅允许 `assets/js/cloud-config.js`；压缩产物 `assets/js/workbuddy-cloud-sdk.js` 跳过扫描。
- 退出码语义固定：`0` 未发现、`1` 发现疑似泄露、`2` 运行错误；CI / 发布流程据此阻断。
- 大输出（git 历史）用 `maxBuffer` 显式扩容，避免误报为运行错误。

## 3. 静态数据生成器规约

- `data-source/*.js` 是人工整理的可读源表，使用紧凑数组行 + 字段表头，便于核对与增量补充；禁止在生成物 `assets/js/*-data.js` 上手改。
- `build-advanced-data.js` 必须校验：唯一 ID（且不含前导空格）、分类枚举合法、数值范围（热量 / MET / 难度 / 份量）、宏量热量自洽（可利用碳水 `max(0, c - fiber) * 4` + 纤维 `2` + 蛋白 `4` + 脂肪 `9`，容差 `max(45, kcal * 0.28)`）。
- 生成物以 IIFE 挂 `window.BalanceFoodAtlasData` / `window.BalanceWorkoutLibraryData`，派生字段（每份营养、GI 分级、营养密度、饱腹感、替代与搭配、1RM/强度/风险等）在构建期算好，运行时只做读取。
- 生成物提交入库；`tests/coverage-report.js` 排除 `*-data.js`，由 `tests/advanced-modules.test.js` 断言数据完整性。

## 4. 修改后自检

```bash
npm run check:secrets                 # 工作区 + git 历史全量扫描
node scripts/check-secrets.js --workspace   # 快速工作区扫描
node scripts/build-advanced-data.js   # 改过 data-source 后重生成并校验
node --test tests/advanced-modules.test.js
```

新增或调整检测规则后，必须确认：对合法文件零误报、对典型密钥形态能报出、且脚本自身不含任何真实密钥片段。
