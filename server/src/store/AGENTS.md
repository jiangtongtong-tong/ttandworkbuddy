# 数据存储层规约（server/src/store）

> 适用 globs：`server/src/store/**/*.js`　|　线上实际持久化文件：`data/db.json`（被 `.gitignore` 排除）

## 职责与文件分工

| 文件 | 导出 | 职责 |
| --- | --- | --- |
| `fileStore.js` | `FileStore` | JSON 文件原子读写与序列化，保证 `data/` 目录存在 |
| `collection.js` | `Collection`, `toPredicate` | 集合 CRUD、主键/条件匹配、分页与计数 |
| `database.js` | `createDatabase`, `COLLECTION_DEFS` | 按 `COLLECTION_DEFS` 装配各集合并绑定到 `FileStore` |

## 可执行约束

1. 写盘必须走 `FileStore` 的统一落盘方法（临时文件 + 重命名或等价原子策略），禁止多处并发直接覆写同一 JSON 文件。
2. `Collection` 的匹配条件经 `toPredicate` 规范化；禁止用不受控字符串拼接构造查询或执行动态代码。
3. 新增集合须先在 `COLLECTION_DEFS` 声明结构并给出默认值，再在 `createDatabase` 中装配。
4. `data/` 下运行时文件一律不入库；用户口令、令牌、业务数据仅存在运行期存储与本机的 `backups/` 备份中。
5. 定时备份请用根目录 `npm run backup:data`，输出含 SHA-256 清单与管理员数据快照。

## 禁止事项

- 禁止把 `backups/`、`data/db.json` 或凭据文件提交到 Git。
- 禁止在 store 层执行鉴权、限流或响应格式化。

## 验证命令

```bash
node --test server/tests/store.test.js
npm run test:server
```
