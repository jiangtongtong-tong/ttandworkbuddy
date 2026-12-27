---
name: balance-review-audit
description: 按《软件工程课程设计》九维评分提示词对 balance 仓库执行静态自查与复评：判定输入形式、统计有效代码行、静态估算测试覆盖、逐项核验规格文档/自编 skills/AI 代理规约/评审规范/CodeBuddy 配置/四项安全扫描/根目录 README，输出每项得分、文件路径证据、扣分理由与 Top 3 改进建议。当用户要求「按评分提示词评审」「复跑评审」「还差多少分」时触发。
version: 1.0.0
author: balance-project
tags: [review, rubric, static-analysis, security-scan, documentation-audit]
applies_to:
  - review/*.md
  - security/scan-report.md
  - README.md
  - docs/*.md
  - AGENTS.md
  - .codebuddy/rules/*.mdc
metadata:
  project: balance-fat-loss-platform
  rubric-total: 100
  dimensions: 9
  static-only: true
---

# balance 课程设计九维评审自查

## 1. 评审原则（不可违反）

1. **只做静态扫描与分析**：评分阶段不安装依赖、不运行仓库中的业务代码与构建脚本；改进阶段才执行命令生成证据。
2. **禁止臆测**：没有文件路径或命令输出证据的项一律 0 分，并注明「未找到证据」。
3. **文档与代码一致性**：所有文档证据必须与 `git ls-files`、实际目录、脚本加载顺序逐项比对；描述不存在模块的文档视为无效证据。
4. **生成物排除**：`node_modules/`、`vendor/`、`dist/`、`build/`、`*.min.*`、锁文件、二进制文件及本仓库构建期生成的 `*-data.js` 不计入有效代码行与覆盖度。

## 2. 决策分支与执行顺序

```text
Step 0 输入判定
├─ 可访问 Git 远程 URL / 含 .git 本地副本 → Git 仓库，不乘 0.9
└─ 纯压缩包（无 .git） → 总分 × 0.9，协作与开发计划证据仅据文档推断

Step 1 (1) 代码工作量 10 分 → npm run count:lines（严格口径：去空行/纯注释/生成物/SDK）
    <1 万行 ≤5 分 | 1~2 万行 ≤8 分 | ≥2 万行 ≤10 分
    检查是否有复制粘贴、注释灌水、空白填充 → 有则判无效行数并扣分

Step 2 (2) 代码测试 10 分 → 静态估算
    确认 tests/ 结构、测试框架（node:test）、assert 数量、CI 测试配置、覆盖率报告文件
    无测试 0 | 覆盖 <50% ≤5 | 覆盖 ≥50% ≤10；有 CI 与覆盖率报告取档内上限

Step 3 (3) 规格驱动开发 20 分 → docs/01~04 逐份核验
    需求分析 / 开发计划 / 运行环境及部署 / 架构及技术选型，各 5 分；核对与 v1.10.1 代码一致性

Step 4 (4) skills 10 分 → 检查 skills/*/SKILL.md
    至少一个自编 skill 5 分；front matter 完整度 + 多步骤/条件分支/工具编排 + 项目相关性再 5 分

Step 5 (5) AI 代理 20 分 → AGENTS.md + 各业务子目录 AGENTS.md
    根目录 ≤10 分；子目录 ≤10 分（按主要模块覆盖率）；检查是否含可执行约束而非口号

Step 6 (6) 评审 10 分 → review/README.md + review/01~09
    有评审规范 5 分；分模块拆分 + 索引 + 可操作检查项/判定标准再 5 分

Step 7 (7) AI 代理配置 10 分 → .codebuddy/rules/*.mdc
    检查规则文件数量、front matter（description/globs）、内容与项目实际一致性

Step 8 (8) 安全扫描 5 分 → security/scan-report.md
    有工具真实输出 1 分；SAST / SCA / 密钥扫描 / 提示词注入每项 1 分，逐项核验工具名、时间、范围、告警明细

Step 9 (9) 根目录 README.md 5 分 → README.md
    项目名称 / 功能描述 / 文件夹分工 / 部署说明 / 其他必要说明各约 1 分，与实际目录比对

Step 10 汇总 → 每项「得分/满分 + 证据 + 扣分理由」、总分、输入形式、README 结论、总评、Top 3 建议
```

## 3. 证据采集命令（只读）

```bash
git ls-files                                      # 文件清单与目录结构核对
npm run count:lines                               # (1) 有效代码行统计口径
grep -rc "assert\." tests/*.test.js               # (2) 断言数量
ls docs/ skills/*/SKILL.md review/ .codebuddy/rules/
find . -name AGENTS.md -not -path './.git/*'      # (5) 规约覆盖率
cat security/scan-report.md                       # (8) 四项扫描工具输出
npm run security:scan                             # 仅在改进阶段 regenerate 报告
```

## 4. 输出格式约束

- 对每个维度输出：**得分 / 满分**、**证据**（文件路径或命令输出摘要）、**扣分理由**。
- 汇总必须包含：总分（含压缩包惩罚后）、输入形式标注、根目录 `README.md` 结论（「存在且要素齐全 / 存在但缺少[要素] / 缺失」）、一句话总评、Top 3 改进建议。
- 评审记录落盘到 `review/08-综合评分与评审记录.md`，并更新 `review/README.md` 索引。

## 5. 常见扣分陷阱（本项目自查清单）

| 陷阱 | 检查方式 |
| --- | --- |
| 旧版本残留（`v1.7.0`、`218 用例`、`71.7%`、`只有 style.css`） | 全局检索文档与 `.mdc`，与 `package.json` 和 `npm test` 结果比对 |
| 生成数据抬高行数 | `count:lines` 排除 `*-data.js`，同时单列「含生成数据」数字供透明核对 |
| 覆盖率靠排除文件虚高 | 确认只排除配置文件与生成数据，业务模块全部纳入 V8 覆盖 |
| 安全报告手写清单 | 核对 `security/scan-report.md` 是否由 `scripts/security-scan.js` 真实输出，含时间戳、范围与告警明细 |
| README 描述不存在的目录 | 逐条比对 `git ls-files` 与 README 目录树 |
