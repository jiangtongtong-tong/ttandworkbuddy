# 安全原语层规约（server/src/security）

> 适用 globs：`server/src/security/**/*.js`　|　根线上入口的同等实现见 `server.js`（`scrypt$<salt>$<derived>` + `crypto.timingSafeEqual`）

## 职责与文件分工

| 文件 | 导出 | 职责 |
| --- | --- | --- |
| `password.js` | `hashPassword`, `verifyPassword`, `passwordStrength` | scrypt（N=16384, r=8, p=1, keyLen=64, salt=16B）口令哈希与常量时间比对 |
| `token.js` | `issueToken`, `verifyToken`, `decodeTokenUnsafe` | HMAC 签名令牌签发、过期与签名校验 |
| `secret.js` | `generateSecret`, `loadOrCreateSecret` | 从环境变量或受限权限本地文件加载签名密钥 |

## 可执行约束

1. 口令只存 scrypt 派生值，格式 `scrypt$<salt-hex>$<hash-hex>`；禁止明文、MD5、SHA-1 或无盐哈希。
2. 口令比对必须走常量时间比较（`../util.safeEqual` / `crypto.timingSafeEqual`），禁止 `===` 直接比较哈希串。
3. 签名密钥仅从 `BALANCE_SECRET` 等环境变量或 `data/` 下 0600 权限文件加载；禁止硬编码密钥或把密钥写入仓库。
4. `decodeTokenUnsafe` 仅可用于诊断，任何鉴权决策必须使用 `verifyToken` 校验签名与过期时间。
5. 新增加密算法须同步更新 `docs/03-运行环境及部署步骤.md` 与 `security/scan-report.md` 取证口径。

## 禁止事项

- 禁止在日志、错误信息或 API 响应中返回口令哈希、盐、签名密钥或完整令牌。
- 禁止为了兼容而降级为弱算法或无校验令牌。

## 验证命令

```bash
npm run check:secrets
node --test server/tests/security.test.js
npm run security:scan
```
