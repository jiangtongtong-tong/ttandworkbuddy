# server/tests 模块规约

> 遵循 [server/AGENTS.md](../AGENTS.md) 与根目录 [AGENTS.md](../../AGENTS.md)。使用 Node 内置 `node:test`，零第三方依赖。

## 1. 文件职责

| 文件 | 覆盖范围 |
| --- | --- |
| `helpers.js` | 临时数据目录、Server 实例启动/关闭、注册登录与 token、请求封装与清理 |
| `api.test.js` | 认证、用户关注、社区发帖/评论/点赞、通知隔离、健康数据、计划、饮水累加、资料更新 |
| `market.test.js` | 健康集市分类、商品筛选、购物车、订单、评价、库存回滚与统计 |
| `router.test.js` | 路由匹配、路径参数、请求体解析、响应封装与错误码 |
| `security.test.js` | 密码哈希、JWT 签发/校验/过期、限流、CORS 与密钥管理 |
| `store.test.js` | 文件原子写、集合操作（含 upsert 对象匹配回归）、数据目录隔离 |

## 2. 必须遵守

- 测试必须使用临时 `BALANCE_DATA_DIR`，结束前删除临时目录并关闭 server / 定时器，避免端口与文件残留。
- 断言跨用户隔离时，至少准备两个账号双向验证（A 读不到 B 的通知 / 订单 / 购物车）。
- 不写真实密钥；测试用 token 与密码只存在于本次进程内存或临时目录。
- 新增端点 / 业务规则必须补对应测试：`npm run test:server` 当前 62 项全绿，任何失败不得提交。
- 后端测试与前端测试独立运行，命令分别为 `npm run test:server` 与 `npm test`。

## 3. 修改后自检

```bash
npm run test:server
npm run check:secrets
```
