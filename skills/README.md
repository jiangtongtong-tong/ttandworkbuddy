# balance 自编 AI 代理技能（Skills）

> 本目录存放 **balance 减脂健康管理平台专属**的自编技能，按 `skills/<skill-name>/SKILL.md` 约定组织，遵循 [Agent Skills 规范](https://agentskills.io/) 的 front matter + 正文结构。全部技能由本项目维护，与真实目录、脚本和测试命令一一对应，非第三方拷贝、非泛化模板。

## 技能索引

| 技能 | 文件 | 触发场景 | 编排的仓库工具 |
| --- | --- | --- | --- |
| 纯逻辑模块脚手架 | [balance-feature-scaffold/SKILL.md](balance-feature-scaffold/SKILL.md) | 「新增一个 XX 模块 / 加个 XX 计算工具 / 按项目规范建个新模块」 | `index.html`、`tests/helpers.js`、`npm test`、`npm run test:coverage` |
| 离线知识库生产线 | [balance-data-pipeline/SKILL.md](balance-data-pipeline/SKILL.md) | 「批量补食物/动作数据 / 生成离线图鉴 / 修数据校验失败」 | `scripts/data-source/*.js`、`scripts/build-advanced-data.js`、`tests/advanced-modules.test.js` |
| 课程设计九维评审 | [balance-review-audit/SKILL.md](balance-review-audit/SKILL.md) | 「按评分提示词评审 / 复跑评审 / 检查还差多少分」 | `scripts/count-effective-lines.js`、`scripts/security-scan.js`、`review/*.md`、`docs/*.md` |

## 加载与执行约定

1. 按需读取对应 `SKILL.md`，不要一次性载入全部技能正文。
2. 每个技能都包含：**front matter 元信息 → 触发条件 → 输入契约 → 决策分支 → 分步执行 → 校验门禁 → 反模式**。分支条件决定跳过哪些步骤，避免机械套模板。
3. 技能中的命令均为本项目实际存在的脚本；任何改动最终必须通过根目录 `AGENTS.md` 规定的验证门禁。
4. 新增或修改技能时，同步更新本索引，并检查技能描述的路径、命令、行数口径是否与当前代码一致（文档与代码不一致按无效证据处理）。
