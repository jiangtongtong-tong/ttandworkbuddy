# 贡献指南（CONTRIBUTING）

> 适用仓库：`jiangtongtong-tong/ttandworkbuddy`（balance 减脂健康管理平台）
> 版本：v1.0　更新：2026-12-28

本项目为《软件工程课程设计》配套工程，采用 **Issue 驱动任务 → 分支开发 → Pull Request 评审 → CI 门禁 → 合并发布** 的协作流程。

## 1. 协作流程

1. **提 Issue**：使用 `.github/ISSUE_TEMPLATE/` 中的模板（缺陷报告 / 功能建议），说明复现步骤、预期行为与验收标准；每个 Issue 对应一个可独立验证的工作单元。
2. **建分支**：从 `main` 切出 `feat/<issue号>-<简述>`、`fix/<issue号>-<简述>` 或 `docs/<简述>`，避免直接在 `main` 上开发。
3. **阅读规约**：先读根 `AGENTS.md` 与改动目录的 `AGENTS.md`；`server/src/` 下六个末级目录各有独立规约，以子目录规约优先，冲突时以根规约「不可协商项」为准。
4. **开发与自检**：本地执行下面「提交前门禁」的全部命令；涉及线上行为时同步更新 `docs/`、`review/` 与 `security/scan-report.md` 取证基线。
5. **提 Pull Request**：按 `.github/pull_request_template.md` 填写变更摘要、关联 Issue（`Closes #N`）、验证证据与回滚方案；等待 CI 双矩阵（Node 18 / 20）通过后再合并。
6. **合并与发布**：合并后确认 CI 绿、共享访问链接同步、必要时先执行 `backups/` 备份再部署；每日 03:00 由自动化任务执行 `npm run backup:data`。

## 2. 提交前门禁（全部必须通过）

```bash
npm test                 # 前端单元测试
npm run test:coverage    # V8 行覆盖率 ≥ 50%
npm run test:server      # 后端单元测试
npm run check:secrets    # 工作区 + git 历史密钥检测
npm run security:scan    # SAST / SCA / 密钥 / 提示词注入四合一扫描
npm run count:lines      # 有效代码行统计
```

## 3. 不可协商项

- **不提交明文密钥**：`assets/js/local-config.js`、凭据文件、`data/db.json`、`backups/` 均在 `.gitignore` 中排除；如需配置文件模板，使用 `*.example.js`。
- **口令只存 scrypt 哈希**：禁止明文、弱哈希或前端绕过服务端校验；初始口令部署后必须通过 `/api/account/password` 轮换。
- **不伪造评审与协作证据**：Issue / PR 必须对应真实改动，不创建无实质内容的占位项，不虚构贡献者身份。
- **文档与代码一致**：修改入口、模块清单、接口或数据模型后，必须同步 `README.md`、`docs/`、`AGENTS.md` 与 `review/08`。

## 4. 评审口径

PR 合并前按 `review/README.md` 索引加载对应专项规范（代码规范、安全与隐私、测试、文档与规约、发布与 Git）；九维课程设计评分标准见 `review/09-课程设计评分标准.md`。
