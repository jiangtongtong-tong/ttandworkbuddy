# server/src 模块规约

> 遵循 [server/AGENTS.md](../AGENTS.md) 与根目录 [AGENTS.md](../../AGENTS.md)。零第三方依赖，仅用 Node 内置模块。

## 1. 分层职责

| 路径 | 职责 | 约束 |
| --- | --- | --- |
| `config.js` | 环境变量读取与默认值 | 不含任何真实密钥；`BALANCE_SECRET` 未配置时自动生成于数据目录 |
| `errors.js` | 错误类型与错误码 | 所有业务错误使用统一类型，由 `errorHandler` 输出 |
| `logger.js` / `util.js` | JSON 日志 / 通用工具 | 日志不打印 token、密码、密钥 |
| `main.js` / `server.js` | 启动入口与 Server 类、中间件链、请求分发 | `main.js` 负责优雅退出；`server.js` 可被测试直接实例化 |
| `http/` | `Context`、`body` 解析、`response` 封装、`router` | 路由匹配支持路径参数，请求体大小设上限 |
| `middleware/` | CORS / 请求 ID / 访问日志 / 限流 / 认证 / 校验 / 错误处理 | 中间件按固定顺序挂载；认证在业务路由前 |
| `security/` | `password`(scrypt) / `token`(HMAC JWT) / `secret` | 密码不明文存储；密钥只从配置或 `.secret` 读取 |
| `store/` | `fileStore`(原子写) / `collection` / `database` | 所有写操作原子落盘；集合查询支持对象匹配与 upsert |
| `services/` | 认证 / 通知 / 健康集市（`marketService.js`） | 业务规则与事务性操作集中在此，路由层只做参数与鉴权转发 |
| `routes/` | 各业务路由（auth / users / posts / notifications / plan / market / health） | 不直接读写文件，统一调用 service 或 store |

## 2. 必须遵守

- 所有用户资源读写必须校验归属：`owner_id` / `recipientId`，禁止仅靠前端传来的 id 信任身份。
- 通知接口只允许 `recipientId === ctx.user.id` 读取，管理员接口单独鉴权。
- 集市价格以元为单位保留两位小数；库存与销量变更集中在 `marketService`，订单取消必须回滚。
- 输入校验失败返回 400 结构化错误，不抛出未捕获异常；所有 async 处理由 `errorHandler` 兜底。
- 新增文件保持 CommonJS（与 `server/package.json` 一致），不引入 ES Module 混用或外部依赖。

## 3. 修改后自检

```bash
node --check server/src/<改动文件>.js
npm run test:server
npm run check:secrets
```
