# server 模块规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录是**可选**零依赖 Node 后端，前端双击 `index.html` 运行不依赖本服务。
> 源码见 [src/AGENTS.md](src/AGENTS.md)，测试见 [tests/AGENTS.md](tests/AGENTS.md)。

## 1. 定位与边界

- 目的：补齐纯静态 + BaaS 做不到的服务端能力——通知严格按 `recipientId` 隔离、服务端数据层、认证 / 限流 / 校验中间件、健康集市服务端流程。
- 前端优先纯静态：任何改动都不得以「必须先启动 server」为前提；云端 / 本地降级路径必须保持可用。
- 零第三方依赖：只用 Node 内置模块；`server/package.json` 不增加 dependencies。

## 2. 启动与配置

```bash
node server/src/main.js     # 或 npm run server，默认 127.0.0.1:8787
npm run test:server         # 后端 60 项测试
```

- 环境变量集中在 `server/src/config.js`：`BALANCE_HOST` / `BALANCE_PORT` / `BALANCE_DATA_DIR` / `BALANCE_SECRET` / `BALANCE_TOKEN_TTL` / `BALANCE_RATE_MAX` / `BALANCE_LOG_LEVEL` / `BALANCE_CORS_ORIGINS` / `seedProducts`。
- 数据落盘在 `server/data/`（JSON 原子写），签名密钥 `.secret`（600 权限）；该目录必须保持 gitignore，禁止入库。
- 默认只监听 `127.0.0.1`，不得在无明确授权时改为 `0.0.0.0`。

## 3. API 与数据约定

- 统一响应：`{ ok, data, meta }`；错误：`{ ok: false, error: { code, message } }`。
- 认证用 scrypt 密码哈希 + HMAC JWT；所有受保护路由先过 `auth` 中间件，再按 `ownerId` / `recipientId` 做归属校验。
- 通知只允许接收者读取；集市购物车、订单、评价按用户归属隔离；管理员操作单独鉴权。
- 价格一律以元为单位、保留两位小数；订单状态流转（含取消回滚库存与销量）走 `marketService`，不得在路由里直接改文件。

## 4. 安全与测试要求

- 密钥不从环境变量以外的位置读取，不写进文档、日志、测试或提交信息；公开文档一律用占位符。
- 输入经 `validator` 中间件校验；异常统一由 `errorHandler` 转成结构化错误，不暴露堆栈。
- 新增端点或业务逻辑必须同步补后端测试；`npm run test:server` 全绿后方可提交。
- 修改 API 形态时同步更新 `server/README.md` 的 API 概览与根目录 `AGENTS.md`。
