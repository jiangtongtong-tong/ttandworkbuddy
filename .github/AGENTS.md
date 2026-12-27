# .github/ 目录规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录管理 GitHub Actions 持续集成最终版模板与协作说明。

## 1. 目录约定

```text
.github/
├── AGENTS.md          # 本规约
└── ci-workflow.yml    # CI 工作流模板（启用路径见第 2 节）
```

## 2. 启用方式与权限说明

- 当前自动化凭据权限为 `gist, read:org, repo`（**不含 `workflow` scope**），GitHub 拒绝由该凭据创建或更新 `.github/workflows/*.yml`，因此 CI 以 `ci-workflow.yml` 最终版模板形式入库（已包含覆盖率报告 Artifact 上传）。
- 具备 `workflow` scope 的维护者执行 `cp .github/ci-workflow.yml .github/workflows/ci.yml` 并推送，即可启用 GitHub Actions（Node 18 / 20 矩阵，push / PR 触发）。
- 项目**零第三方依赖**：CI 中禁止执行 `npm install` 或任何依赖安装命令，直接使用 Actions 自带 Node.js。

## 3. 检查项约束

- 模板必须按序执行：全量 `node --check`、`npm test`、`npm run test:coverage`（`set -o pipefail | tee coverage-report.txt` 并上传 Artifact）、`npm run test:server`、`npm run check:secrets`、`npm run security:scan`、`npm run count:lines`。
- 工作流只做验证，不得在 CI 中改写并强制推送仓库文件；若有生成物（如 `security/scan-report.md`），需由维护者在本地重跑并提交。
- 最小权限：`permissions: contents: read`，不使用未固定版本的第三方 Action 执行仓库代码。

## 4. 修改后自检

```bash
node -e "console.log(require('fs').readFileSync('.github/ci-workflow.yml','utf8').length > 0)"
npm test
```
