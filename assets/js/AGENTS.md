# assets/js 模块规约

> 本目录存放全部浏览器端 JavaScript。遵循根目录 [AGENTS.md](../../AGENTS.md) 的不可协商项。

## 1. 文件与依赖

| 文件 | 职责 | 依赖 |
| --- | --- | --- |
| `workbuddy-cloud-sdk.js` | WorkBuddy 云服务 SDK | 无；**压缩产物，禁止手改** |
| `cloud-config.js` | 公开云配置（endpoint / key / 模型） | SDK |
| `data.js` | 静态数据集 | 无 |
| `engine.js` | 营养规则引擎 | data |
| `store.js` | 存储与本地账号 | data（种子数据） |
| `community-cloud.js` | 社区云同步 | SDK + config |
| `map-tracker.js` | 高德地图轨迹 | 高德 SDK（可选） |
| `wellness.js` | 饮水/食材/周报纯计算 | 无 DOM；数据由 app/store 传入 |
| `app.js` | 主控与 UI | 以上全部 |

所有文件都是 `(function (global) { ... })(window)` 形式的 IIFE，末尾挂 `global.BalanceXxx`。新增模块必须沿用该模式，并在 `index.html` 中按依赖顺序引入。

## 2. engine.js 规约

- 营养公式集中在 `calcBMR` / `calcTarget`：BMR 用 Mifflin-St Jeor，减脂 ×0.8、增肌 ×1.12。
- 忌口收集统一走 `collectAvoidIds`（健康状况 + 过敏原 + 饮食偏好），新增规则要在 `data.js` 对应表补全 `avoid` 数组。
- `generateDayMenu` 的去重、配额、加料逻辑改动后，必须验证三餐/四餐菜名不重复，且跨餐次食材不重叠。
- 热量计算以最终食材为准（`FOODS.find(x => x.name === it.food)`），显示与用料必须一致。
- 输出是「科学估算而非医疗诊断」，不要在文案里写成处方。

## 3. store.js 规约

- `KEY` 常量集中定义；新增键必须同步更新 `resetAll()`。
- 个人数据一律 `this._userKey(KEY.X)`；社区数据（`POSTS` / `SPORT_POSTS`）全局共享。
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
- 系统提示词改动要同时评估：份量单位、标签与步骤矛盾、各餐次多样性、餐次数（三餐/四餐）、厨房条件。
- 模型输出经 `normalizeMenuResult` 规整后才交给渲染；字段缺失要有合理兜底。
- 错误码 `capability_disabled` 单独提示「需在设置中开启 AI 能力」；其他错误给通用文案并回退本地引擎。

### 4.3 渲染
- `renderRecipes` / `renderPlan` / `renderDashboard` 等用模板字符串 + `esc()` 转义，防 XSS。
- 所有用户可控文本（菜名、笔记、昵称）必须经 `esc()`。
- 列表渲染后重新绑定事件监听器，不要依赖事件委托的隐式行为。

### 4.4 仪表盘
- 热量目标优先级：`S.getKcalGoal()` > `plan.target.kcal` > 显示「—」。
- 剩余热量负数显示 0 并给红色提醒，不要显示负数。
- 运动打卡增删后调用 `this.renderEnergy()` 刷新总账。

## 5. map-tracker.js 规约

- 只使用高德地图；Key / 安全密钥来自 `index.html` 占位符。
- 定位坐标 WGS-84，绘制前用 `wgs84ToGcj02` 转 GCJ-02；境外坐标不转换。
- 距离用 8 秒质心 + Haversine 累计，过滤 > 30m/s 跳点与静止抖动。
- 无地图 SDK / 无定位权限时降级示意图，功能不中断。
- 坐标只存本机，不上云、不进社区数据。

## 6. cloud-config.js / community-cloud.js 规约

- `publishableKey` 可下发前端；服务端按 Origin 校验，不要在此放私密密钥。
- 模型名用 `auto`，避免绑定具体模型导致下线后调用失败。
- 社区失败不影响本地使用；本地种子数据始终可用。

## 7. 修改后自检

```bash
node --check assets/js/<改动文件>.js
npm test
npm run test:coverage
```
