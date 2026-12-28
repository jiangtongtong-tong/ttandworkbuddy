# tests 模块规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。测试是发布的硬门槛。

## 1. 文件职责

| 文件 | 覆盖范围 |
| --- | --- |
| `helpers.js` | 沙箱与替身：localStorage、DOM、fetch、geolocation、V8 filename |
| `engine.test.js` | 营养公式、计划、菜谱生成、热量估算、识别、运动方案 |
| `store.test.js` | 账号、用户隔离、日记、体重、目标、日志、社区、重置 |
| `app.test.js` | 主控纯函数：解析、规整、多样性、配图、图表、餐次推断 |
| `modules.test.js` | 数据完整性、云服务降级、地图基础能力 |
| `integration.test.js` | 主流程串联：计划 → 菜谱 → 日记 → 体重 → 打卡 → 社区 |
| `map-detail.test.js` | 坐标转换、Haversine 距离、质心、定位状态机 |
| `wellness.test.js` | 饮水、食材估重、周报等纯计算 |
| `extras.test.js` | 本地商品目录、云数据库退役降级、集市 UI 纯函数、AI 教练错误码与支付物流闭环 |
| `market-logistics.test.js` | 价格明细、优惠券、支付超时/分期、运费险、状态机、分包裹、物流与售后 |
| `market-commerce.test.js` | 集市购物车勾选、领券、下单、物流与售后流程 |
| `community-forum.test.js` | 统一社区饮食/运动分类、话题统计、排序搜索、热度、楼中楼、分页与图片可选发布器 |
| `challenge.test.js` | 挑战定义、本地日期、连续天数、进度日历、达标判定、用户隔离持久化 |
| `advanced-modules.test.js` | 静态食物/动作数据完整性、食物图鉴、训练计划、数据洞察与 SVG、成就等级、周备餐、子导航 |
| `backend-client.test.js` | 请求候选动态构造、401 令牌容错、网关异常降级与令牌保留 |
| `coverage-report.js` | 运行测试并生成 V8 行覆盖率报告（阈值 50%） |

按需加载的模块（集市 / 教练 / 统一社区论坛 / 挑战 / 举报客户端）在 `createContext({ loadExtras: true, exposeInternals: true })` 下测试，避免影响既有用例；进阶工具与大型静态数据在 `createContext({ loadAdvanced: true })` 下测试。`tests/helpers.js` 的 `SOURCE_ORDER` / `EXTRA_SOURCE_ORDER` / `ADVANCED_SOURCE_ORDER` 必须与 `index.html` 脚本顺序保持一致；断言以 v2.0.0 架构为准（统一社区、共享入口页内登录、云数据库退役、无社区收藏、站内结算）。

## 2. 沙箱规则

- 一律通过 `helpers.js` 的 `createContext()` / `loggedInContext()` 加载源码，不要在测试里直接 `require` 生产文件。
- 源码用 `vm.runInContext(code, sandbox, { filename })` 加载，filename 必须是真实源码路径（覆盖率依赖）。
- 需要访问 IIFE 内部纯函数时，用 `exposeInternals: true`，由 helpers 在测试期注入导出；**绝不修改磁盘上的生产源码**。
- 替身要最小化且行为贴近浏览器：localStorage 字符串存取、classList 集合、事件监听可触发。

## 3. 断言注意

- **跨 realm**：vm 沙箱创建的数组/对象与测试文件原型不同，禁止 `assert.deepEqual` 直接比较；用 `.join()`、逐字段或 `JSON.stringify` 比较。
- **DOM 类型**：`textContent` 写入数字后仍是 number，断言用 `String(...)` 包裹。
- **随机性**：本地菜谱生成含 `Math.random()`，不要断言具体菜名；断言结构完整、餐次对应、数量正确。
- **异步**：`for await` 只能在 `async` 测试回调里用；异步活动（定时器、watchPosition）必须在测试结束前 `stop()` / `destroy()` 清理，否则 node:test 报 unhandledRejection。
- **时间**：需要固定时间时用 `createContext({ now: <timestamp> })`。

## 4. 新增测试流程

1. 判断是纯函数 / 模块 / 流程，选对应测试文件。
2. 若需新的内部函数，先在 `helpers.js` 的 `exposeInternals` 注入列表追加。
3. 写测试，先单独跑：`node --test tests/<file>.test.js`。
4. 再全量跑：`npm test`。
5. 检查覆盖率：`npm run test:coverage`，确认 ≥ 50%。

## 5. 覆盖率算法说明

- Node 原生 `--experimental-test-coverage` 不统计 `vm.runInContext` 脚本，因此用 `NODE_V8_COVERAGE` 环境变量收集原始数据。
- V8 ranges 是嵌套的：最外层 IIFE 只要执行过就 count > 0，不能据此认为所有行都执行了。按 istanbul 思路取「包含该位置的最内层 range」的 count。
- 每个测试进程生成独立 JSON，同一脚本在不同进程执行范围不同；必须**按进程分别计算、按行取并集**。直接跨进程合并会让同一 offset 同时存在 count=0 与 count>0 的最内层 range，导致覆盖率随机波动。
- 只统计 `assets/js/*.js`，排除测试自身、Node shim、配置文件（`local-config*.js`）与自动生成的静态数据模块（`*-data.js`）；后者由构建期校验与 `advanced-modules.test.js` 数据完整性单测保障。
