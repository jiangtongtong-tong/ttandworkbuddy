# balance 后端服务（可选层）

零第三方依赖的 Node.js 后端，用内置模块实现。它是**可选增强层**：前端 `index.html` 依然双击即用、纯静态运行，无需后端；本服务用于补齐纯静态架构做不到的能力——尤其是**通知按接收者隔离**。

## 为什么需要它

纯静态 + BaaS 架构下，社区数据是「全部可读」的，通知内容理论上其他用户也能读到（前端只展示自己的）。本服务通过服务端数据层，让通知严格按 `recipientId` 隔离：Bob 永远读不到 Alice 的通知。

## 启动

```bash
node server/src/main.js
# 或
npm run server
```

默认监听 `127.0.0.1:8787`。数据存于 `server/data/`（JSON 文件，原子写），签名密钥同目录 `.secret`（600 权限）。

## 配置（环境变量）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `BALANCE_HOST` | 127.0.0.1 | 监听地址 |
| `BALANCE_PORT` | 8787 | 端口 |
| `BALANCE_DATA_DIR` | server/data | 数据目录 |
| `BALANCE_SECRET` | 自动生成 | JWT 签名密钥 |
| `BALANCE_TOKEN_TTL` | 604800 | token 有效期（秒） |
| `BALANCE_RATE_MAX` | 120 | 每分钟请求上限 |
| `BALANCE_LOG_LEVEL` | info | debug/info/warn/error/silent |
| `BALANCE_CORS_ORIGINS` | 本地地址 | 允许的来源，逗号分隔 |

## 测试

```bash
npm run test:server
# 或
cd server && npm test
```

60 个测试覆盖：密码哈希、JWT、文件存储、集合操作（含 upsert 对象匹配回归）、路由匹配、认证/注册/发帖/评论/点赞/关注/通知隔离/健康数据/计划/饮水累加/资料更新，以及健康集市完整流程（分类/商品/购物车/订单/评价/库存回滚/统计）。

## API 概览

全部响应包成 `{ ok, data, meta }`；错误为 `{ ok: false, error: { code, message } }`。

- `GET /health` — 健康检查
- `GET /api/routes` — 路由清单
- 认证：`POST /api/auth/register|login|refresh|password`、`GET /api/auth/me`、`PATCH /api/auth/profile`
- 用户：`GET /api/users/:id`、`POST|DELETE /api/users/:id/follow`、`GET .../followers|following`
- 社区：`GET|POST /api/posts`、`GET|PATCH|DELETE /api/posts/:id`、`POST .../comments`、`POST .../react`
- 通知：`GET /api/notifications`、`GET .../unread-count`、`POST .../:id/read`、`POST .../read-all`
- 健康：`GET|POST /api/health/logs`、`GET|POST /api/health/water`、`GET|POST /api/health/weight`、`GET /api/health/summary`
- 计划：`GET|POST /api/plans`、`GET|PATCH|DELETE /api/plans/:id`、`GET|POST /api/recipes`、`GET|POST /api/challenges`
- **健康集市**：
  - 分类：`GET /api/market/categories`、`POST /api/market/categories`（管理员）
  - 商品：`GET /api/market/products`（支持 `category/q/sort/minPrice/maxPrice/featured/分页`）、`GET .../products/:id`（含相关推荐）、`POST|PATCH|DELETE .../products`（管理员）
  - 购物车：`GET|POST|DELETE /api/market/cart`、`PATCH /api/market/cart/:productId`
  - 订单：`POST|GET /api/market/orders`、`GET .../orders/:id`、`POST .../orders/:id/status`（管理员，状态流转含库存回滚）
  - 评价：`GET|POST /api/market/products/:id/reviews`、`DELETE /api/market/reviews/:id`
  - 统计：`GET /api/market/stats`

集市首次启动自动种入 5 个分类与 9 件示例商品（`seedProducts: false` 可关闭）。商品评分由评价实时计算，下单自动扣库存/累加销量，取消订单回滚库存与销量。所有价格以元为单位、保留两位小数。

## 架构

```
server/src/
  config.js          配置加载与默认值
  errors.js          错误类型体系
  logger.js          JSON 日志
  util.js            通用工具
  server.js          Server 类、中间件链、请求分发
  main.js            启动入口与优雅退出
  http/              Context / 响应封装 / 请求体解析 / 路由器
  middleware/        CORS / 请求ID / 访问日志 / 限流 / 认证 / 校验 / 错误处理
  security/          密码哈希(scrypt) / JWT(HMAC) / 密钥管理
  store/             文件存储 / 集合抽象 / 数据库初始化
  services/          认证服务 / 通知服务 / 健康集市服务(marketService)
  routes/            各业务路由（含 marketRoutes）
```

数据按用户 ID 隔离；通知以 `recipientId` 为唯一读取边界，从根本上避免跨用户泄露。
