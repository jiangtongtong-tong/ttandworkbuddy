# 业务服务层规约（server/src/services）

> 适用 globs：`server/src/services/**/*.js`

## 职责与文件分工

| 文件 | 导出 | 职责 |
| --- | --- | --- |
| `authService.js` | `createAuthService`, `USERNAME_RE`, `EMAIL_RE` | 注册、登录、资料与口令业务规则 |
| `marketService.js` | `createMarketService`, `PRODUCT_*`, `ORDER_STATUS` | 商品目录、库存、购物车与订单状态机 |
| `notificationService.js` | `createNotificationService`, `NOTIFICATION_TYPES` | 通知生成、已读与清理 |

## 可执行约束

1. 服务通过工厂函数 `createXxxService(db, options)` 注入数据层，禁止在模块顶层直接读写 `data/db.json`。
2. 所有写操作先做领域校验（枚举值、所有权、状态转移合法性），不满足时抛 `errors.js` 中对应的 `AppError` 子类。
3. 口令变更必须调用 `../security/password` 的 scrypt 哈希；订单状态只能沿 `pending → paid → shipped → completed`（或 `cancelled`）推进，不得逆行。
4. 返回给路由层的数据需 `deepClone`，防止调用方修改共享内存态。
5. 新增服务方法须在 `server/tests/` 中补充对应断言。

## 禁止事项

- 禁止在 services 层直接发送 HTTP 响应或操作 `req`/`res`。
- 禁止把第三方 AI 或外部接口密钥硬编码在服务代码中。

## 验证命令

```bash
node --test server/tests/market.test.js server/tests/security.test.js
npm run test:server
```
