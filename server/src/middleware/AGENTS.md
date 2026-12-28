# 中间件层规约（server/src/middleware）

> 适用 globs：`server/src/middleware/**/*.js`

## 职责与文件分工

| 文件 | 导出 | 职责 |
| --- | --- | --- |
| `requestId.js` | `createRequestId`, `HEADER` | 生成/透传 `x-request-id` 并回写响应头 |
| `accessLog.js` | `createAccessLog`, `clientIp` | 结构化访问日志（不含敏感请求体与令牌） |
| `cors.js` | `createCors`, `normalizeOrigin` | 规范化 Origin 白名单与预检响应 |
| `auth.js` | `createAuth`, `extractBearer`, `requireRole` | 令牌解析、会话校验与角色门禁 |
| `validator.js` | `validate`, `applyRules`, `rules` | 声明式字段校验（必填、长度、枚举、正则等） |
| `rateLimit.js` | `createRateLimit`, `clientKey` | 滑动窗口限流，超限抛 `TooManyRequestsError` |
| `errorHandler.js` | `createErrorHandler` | 将 `AppError` 归一为状态码与 `{ ok:false, msg }` |

## 可执行约束

1. 中间件统一返回 `(ctx, next)` 形式的可组合函数，异常交由 `errorHandler.js` 统一处理，不自行发送 500。
2. 鉴权令牌校验必须调用 `../security/token` 的 `verifyToken`，禁止自行解析 JWT 载荷当会话依据。
3. 角色限制使用 `requireRole(...roles)`；管理端接口必须至少要求 `admin`，不得仅靠前端隐藏入口。
4. `accessLog` 与 `requestId` 不得记录 `Authorization`、`x-balance-token`、密码与请求体内容。
5. `cors` 对 `OPTIONS` 预检应直接放行并声明允许的自定义头（含 `x-balance-token`）。

## 禁止事项

- 禁止在中间件中修改业务数据或写数据库。
- 禁止使用通配符 `*` 作为生产环境 CORS 白名单。

## 验证命令

```bash
node --test server/tests/router.test.js server/tests/security.test.js
npm run test:server
```
