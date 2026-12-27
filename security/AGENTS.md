# security/ 目录规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录存放 **工具真实输出**的安全扫描结果，禁止手工编造告警清单。

## 1. 文件职责

| 文件 | 职责 | 生成方式 |
| --- | --- | --- |
| `scan-report.md` | 四合一安全扫描报告（SAST / SCA / 密钥扫描 / 提示词注入） | `npm run security:scan` |
| `scan-results.json` | 同一次扫描的结构化机器可读结果 | `npm run security:scan` |

## 2. 报告有效性要求

- 必须包含：工具名与版本、扫描时间（ISO 8601）、Git HEAD、扫描范围与排除项、四项分项结果、告警明细（规则/级别/文件:行/证据/修复建议）或明确的「未发现告警」、修复记录。
- 密钥命中片段必须脱敏，禁止在报告中回显完整密钥。
- 修改扫描规则或加固源码后，必须重跑 `npm run security:scan` 并连同新报告一起提交，避免报告与代码脱节。

## 3. 禁止事项

- 手写或复制粘贴一份「0 告警」报告替代工具输出。
- 为消除告警而放宽规则阈值或把业务源码加入排除列表；修复必须落在真实缺陷上。
- 把真实密钥写进 `assets/js/local-config.js` 之外的任何入库文件（前者已被 `.gitignore` 排除）。

## 4. 修改后自检

```bash
npm run security:scan
npm run check:secrets
```
