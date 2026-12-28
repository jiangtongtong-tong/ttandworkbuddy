# HTTP 原语层规约（server/src/http）

> 适用 globs：`server/src/http/**/*.js`　|　入口参考：`server/src/server.js`、`server/src/main.js`

## 职责与文件分工

| 文件 | 导出 | 职责 |
| --- | --- | --- |
| `body.js` | `readRaw`, `parseBody` | 按 `Content-Length` 限长读取请求体，解析 JSON / form-urlencoded |
| `context.js` | `Context` | 封装 req/res、路径参数、查询参数、状态与本地上下文 |
| `response.js` | `send`, `ok`, `created`, `noContent`, `paged`, `fail` | 统一 JSON 响应结构（含 `ok` 字段与错误码） |
| `router.js` | `Router`, `compilePath` | 路径模式编译、正则参数提取与 405 方法统计 |

## 可执行约束

1. 所有响应必须经本层 `response.js` 输出，禁止在路由或中间件里直接 `res.end(JSON.stringify(...))`。
2. `readRaw` 必须保留字节上限校验；超限抛 `PayloadTooLargeError`，非法编码抛 `BadRequestError` / `UnsupportedMediaError`。
3. `Context` 的路径/查询解码必须走 `decodeURIComponentSafe`，解码失败返回 400，不得让异常冒泡为 500。
4. `Router` 编译的正则须对字面量做 `escapeRegex` 转义；同一路径不同方法应返回带 `Allow` 头的 405。
5. 只依赖 Node 内置模块与 `../errors`、`../util`，禁止引入第三方 HTTP 框架。

## 禁止事项

- 禁止把请求体原文、令牌或密码写入响应与日志。
- 禁止在 `http/` 层写业务规则（鉴权、积分、订单、社区）。

## 验证命令

```bash
node --test server/tests/router.test.js
npm run test:server
```
