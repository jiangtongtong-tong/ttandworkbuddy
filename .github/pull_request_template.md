## 变更摘要

简述本次改动做了什么、为什么做，以及关键实现点。

## 关联 Issue

Closes #

## 影响范围

- [ ] 前端页面 / 脚本 / 样式
- [ ] 根线上后端 `server.js` 或 `server/src/`
- [ ] 文档 / 规约 / 评审记录
- [ ] CI / 安全扫描 / 备份脚本
- [ ] 线上共享链接部署

## 验证证据

```text
npm test                : __ / __
npm run test:coverage   : __%
npm run test:server     : __ / __
npm run check:secrets   : 通过
npm run security:scan   : __ 告警
CI (Node 18 / 20)       : 通过 / 待运行
```

## 兼容性与回滚

- 是否改变现有账号、会话或数据结构（DB v3）：
- 回滚方式（必要时先恢复 `backups/` 快照）：

## 自查清单

- [ ] 已阅读改动目录的 `AGENTS.md` 并遵守不可协商项
- [ ] 文档与代码实际结构、行数、扫描基线一致
- [ ] 未提交密钥、凭据、`data/db.json` 或 `backups/`
