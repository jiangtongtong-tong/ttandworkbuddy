# .github/ 目录规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录管理已启用的 GitHub Actions 持续集成工作流与协作说明。

## 1. 目录约定

```text
.github/
├── AGENTS.md              # 本规约
├── workflows/
│   └── ci.yml              # 已启用的 CI 工作流
└── ci-workflow.yml        # 参考模板（历史留档）
```

## 2. 生效工作流与权限说明

- 生效工作流位于 `.github/workflows/ci.yml`（Node 18 / 20 矩阵，push / PR 到 `main` 自动触发），执行语法检查、测试、覆盖率门禁与四合一安全扫描，并上传覆盖率报告 Artifact。
- `.github/ci-workflow.yml` 保留为参考模板；两者内容变更须保持同步。自动化凭据若不含 `workflow` scope 将无法修改生效工作流，需由维护者操作。
- 项目**零第三方依赖**：CI 中禁止执行 `npm install` 或任何依赖安装命令，直接使用 Actions 自带 Node.js。

## 3. 检查项约束

- 工作流必须按序执行：全量 `node --check`、`npm test`、`npm run test:coverage`（`set -o pipefail | tee coverage-report.txt` 并上传 Artifact）、`npm run test:server`、`npm run check:secrets`、`npm run security:scan`、`npm run count:lines`。
- 工作流只做验证，不得在 CI 中改写并强制推送仓库文件；若有生成物（如 `security/scan-report.md`），需由维护者在本地重跑并提交。
- 最小权限：`permissions: contents: read`，不使用未固定版本的第三方 Action 执行仓库代码。

## 4. 修改后自检

```bash
node -e "console.log(require('fs').readFileSync('.github/workflows/ci.yml','utf8').length > 0)"
npm test
```
