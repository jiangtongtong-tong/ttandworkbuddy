---
name: balance-data-pipeline
description: 维护 balance 平台的离线知识库生产线：编辑 scripts/data-source/ 中人工整理的食物与训练动作源表，经 scripts/build-advanced-data.js 唯一性、分类、MET/难度与宏量自洽校验后生成 assets/js/*-data.js 静态 IIFE 数据模块，并同步完整性测试与覆盖率排除规则。当需批量补充食物/动作数据或修复构建校验失败时触发。
version: 1.1.0
author: balance-project
tags: [data-pipeline, validation, offline-dataset, nutrition, exercise]
applies_to:
  - scripts/data-source/*.js
  - scripts/build-advanced-data.js
  - assets/js/*-data.js
  - tests/advanced-modules.test.js
  - tests/coverage-report.js
metadata:
  project: balance-fat-loss-platform
  runtime-build-required: false
  generated-data-excluded-from-coverage: true
---

# balance 离线知识库生产线

## 1. 为什么存在这条流水线

浏览器端需要在 `file://` 下离线检索 361 种食物与 215 个训练动作，但手写数千行派生字段既易错又难维护。因此把「人工源表」与「派生字段生成 + 校验」分离：

```text
scripts/data-source/foods.js ─┐
                              ├─→ scripts/build-advanced-data.js ─→ assets/js/food-atlas-data.js
scripts/data-source/exercises.js ─┘        （校验 + 派生）        → assets/js/workout-library-data.js
```

生成物是**提交入库的静态 IIFE**，运行时零构建、零依赖；构建脚本只供维护者使用，不属于运行链路。

## 2. 源表契约（改数据前必读）

### 食物源表 `scripts/data-source/foods.js`

每条 14 字段：`[id, name, cat, kcal, p, c, f, fiber, gi, servingG, unit, allergens, tags, cooking]`

- `cat` 必须属于 `CATEGORIES` 的 11 类之一：`protein,seafood,soy,grain,tuber,vegetable,fruit,dairy,nut,fat,drink`。
- `kcal` 为每 100g 热量；`p / c / f / fiber` 为每 100g 克数；`gi` 为升糖指数整数或 0（未知）。
- `allergens` 使用固定英文键（如 `milk,egg,soy,gluten,nut,shellfish`），多个用逗号分隔。

### 动作源表 `scripts/data-source/exercises.js`

每条 14 字段：`[id, name, category, muscle, secondary, equipment, difficulty, met, sets, reps, restSec, cues, mistakes, contraindications]`

- `category` 必须属于 10 类之一：`chest,back,legs,shoulders,arms,core,cardio,mobility,rehab,functional`。
- `difficulty` 为 `beginner|intermediate|advanced`；`met` 在 1.5–12 之间；`contraindications` 为伤病禁忌关键词，供 `workout-lab.js` 的 `isSafeFor()` 筛查。

## 3. 决策分支：校验失败时怎么修

```text
运行 node scripts/build-advanced-data.js
├─ 唯一 ID 冲突 / 前导空格（如 ' Cuban_press'）
│   └─ 修源表 id，禁止在构建脚本里静默 trim 或去重掩盖错误
├─ 分类非法
│   └─ 核对是否应归入既有 11/10 类，不随意新增分类（会破坏 UI 筛选）
├─ 宏量与热量偏差过大
│   └─ 先按公式 macroKcal = p*4 + max(0, c - fiber)*4 + fiber*2 + f*9 复算
│       ├─ 高纤维食物（麸皮、可可粉等）常见错误是热量填成了可利用碳水口径 → 校正 kcal
│       └─ 确认宏量数值本身无误后，再调 kcal，禁止放宽校验阈值了事
└─ 校验通过
    └─ 生成物自动写入 assets/js/*-data.js，检查 diff 是否符合预期
```

**硬约束**：构建脚本不得为了通过校验而删除记录、放宽阈值或忽略错误；修复必须落在源表数据本身。

## 4. 派生字段与生成物约定

生成器为每条记录补充 UI 与推荐逻辑所需字段：

- 食物：`perServing`、`proteinRatio`、`nutrientDensity`、`satietyScore`、`giLevel`、`goals`、`alternatives`、`pairings`、`storage`、`note`。
- 动作：`caloriesPerMin70`、`intensity`、`strengthType`、`unilateral`、`requiresSpotter`、`riskLevel`、`warmup`、`cooldown`、`progression`、`substitutions`。

生成文件顶部注明「由 scripts/build-advanced-data.js 生成，请勿手改」，并导出：

```js
global.BalanceFoodAtlasData = { CATEGORIES, FOODS };
global.BalanceWorkoutLibraryData = { CATEGORIES, EXERCISES };
```

生成物必须在 `index.html` 中排在 `food-atlas.js` / `workout-lab.js` 之前；在 `tests/helpers.js` 的 `ADVANCED_SOURCE_ORDER` 中保持同样顺序。

## 5. 校验门禁

```bash
node scripts/build-advanced-data.js
node --check assets/js/food-atlas-data.js
node --check assets/js/workout-library-data.js
node --test tests/advanced-modules.test.js    # 数据完整性、唯一 ID、分类、宏量自洽
npm test
npm run test:coverage
```

`tests/coverage-report.js` 的 `isSkipped` 必须排除 `*-data.js`：生成数据不计入行覆盖率，正确性由构建期校验与完整性单测保障，避免纯数据行拉低覆盖率数字。

## 6. 反模式

- 直接手改 `assets/js/*-data.js` 而不改源表，下次构建即被覆盖。
- 用随机组合或脚本复制粘贴批量造数凑行数（评审按无效行数处理）。
- 把构建脚本加入 `index.html` 运行时加载链，破坏零构建与 `file://` 可用性。
- 新增分类却未同步 `CATEGORIES`、UI 筛选器与 `docs/01` 需求文档。
