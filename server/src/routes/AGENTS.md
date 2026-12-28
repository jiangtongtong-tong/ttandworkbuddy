# 路由注册层规约（server/src/routes）

> 适用 globs：`server/src/routes/**/*.js`

## 职责与文件分工

| 文件 | 职责 |
| --- | --- |
| `index.js` / `registerRoutes` | 按模块顺序统一注册全部路由 |
| `authRoutes.js` | 注册 / 登录 / 令牌校验（经 `middleware/validator`） |
| `userRoutes.js` | 用户资料、关注与分页列表 |
| `postRoutes.js` | 帖子、评论、点赞与话题聚合 |
| `notificationRoutes.js` | 通知列表与已读状态 |
| `healthRoutes.js` | 饮食 / 运动日志、连续打卡与统计 |
| `planRoutes.js` | 计划生成与任务进度 |
| `marketRoutes.js` | 商品检索、购物车与订单 |

## 可执行约束

1. 每个模块只导出 `registerXxxRoutes(router, app)`，由 `routes/index.js` 统一挂载，禁止散落注册。
2. 写接口必须前置 `createAuth` / `requireRole`，并对入参使用 `middleware/validator`；资源归属通过 `app` 注入的服务校验。
3. 错误统一抛 `errors.js` 子类，由 `middleware/errorHandler.js` 转为 `{ ok:false, msg }`；禁止在路由内返回裸 500。
4. 新增路由须在 `server/tests/` 中覆盖成功、未授权与非法入参三类用例。

## 版本与一致性提醒（重要）

- 线上实际入口为根目录 `server.js`（DB v3、统一社区 `board:'community'`、`category:'饮食'|'运动'`、scrypt 口令与自助改密 `/api/account/password`）。
- 本 `server/src/` 是可独立启动的模块化服务端（`npm run server:modular`）；其中 `postRoutes.js` 仍保留 `BOARDS = ['food', 'sport']` 的旧双板块常量。修改根线上行为请改 `server.js`，不要误改此处；若将模块化服务端用于生产，须先把板块模型迁移到统一社区。

## 验证命令

```bash
npm run test:server
node --test server/tests/api.test.js server/tests/router.test.js
```
