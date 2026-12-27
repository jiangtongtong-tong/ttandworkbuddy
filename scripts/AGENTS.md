# scripts 模块规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录存放仓库维护脚本（Node 内置模块，零第三方依赖）。

## 1. 文件职责

| 文件 | 职责 | 调用方式 |
| --- | --- | --- |
| `check-secrets.js` | 扫描工作区与 git 历史中的疑似明文密钥（32 位十六进制高德 Key / `wbpk_` 长串） | `npm run check:secrets`；支持 `--workspace` / `--history` |

## 2. 编写约定

- 仅用 Node 内置模块（`node:fs` / `node:path` / `node:child_process` 等），禁止引入运行时依赖，保持零构建。
- 文件头注释写明：目的、设计原则、用法与退出码约定。
- 检测规则识别「密钥形态」而非硬编码具体旧 Key 值：脚本本身不得成为新的泄露点。
- 白名单收窄到最小：`WBPK_ALLOWED` 仅允许 `assets/js/cloud-config.js`；压缩产物 `assets/js/workbuddy-cloud-sdk.js` 跳过扫描。
- 退出码语义固定：`0` 未发现、`1` 发现疑似泄露、`2` 运行错误；CI / 发布流程据此阻断。
- 大输出（git 历史）用 `maxBuffer` 显式扩容，避免误报为运行错误。

## 3. 修改后自检

```bash
npm run check:secrets                 # 工作区 + git 历史全量扫描
node scripts/check-secrets.js --workspace   # 快速工作区扫描
```

新增或调整检测规则后，必须确认：对合法文件零误报、对典型密钥形态能报出、且脚本自身不含任何真实密钥片段。
