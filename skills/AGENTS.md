# skills/ 目录规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录只存放 **balance 项目自编**的 AI 代理技能，禁止直接拷贝第三方 skill 充数。

## 1. 目录约定

```text
skills/
├── README.md                # 技能索引与加载约定（新增技能必须同步）
└── <skill-name>/SKILL.md    # 一个技能一个目录，文件名固定为 SKILL.md
```

## 2. SKILL.md 必填结构

1. YAML front matter：`name`、`description`、`version`、`author`、`tags`、`applies_to`、`metadata`。
2. 正文按「触发条件与边界 → 输入契约 → 决策分支 → 分步执行 → 校验门禁 → 反模式」组织。
3. 所有提到的路径、命令、文件数必须与当前仓库实际一致；禁止泛化模板和口号式步骤。
4. 至少包含一个条件分支（按场景决定跳过哪些步骤）与工具编排（明确的命令序列）。

## 3. 禁止事项

- 不得包含真实密钥、用户隐私或可执行的破坏性命令（`rm -rf` 等）。
- 不得声称项目存在实际上不存在的模块、脚本或测试数据。
- 修改技能后必须同步 `skills/README.md` 索引，并核对 `AGENTS.md` 与 `docs/` 中是否引用了旧技能名。

## 4. 修改后自检

```bash
npm test                # 技能中引用的测试命令仍有效
npm run count:lines     # 技能中提到的统计口径未变
```
