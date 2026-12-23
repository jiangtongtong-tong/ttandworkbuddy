# .codebuddy 模块规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录存放 CodeBuddy 的规则配置。

## 1. 目录结构

```
.codebuddy/
├── AGENTS.md              # 本文件
└── rules/
    ├── project.mdc        # 项目总规则（alwaysApply）
    ├── js-module.mdc      # JS 模块开发规则
    ├── css-ui.mdc         # 样式与 UI 规则
    ├── ai-recipe.mdc      # AI 菜谱专项规则
    ├── security.mdc       # 安全与隐私规则
    ├── testing.mdc        # 测试规则
    └── git-release.mdc    # 发布与 Git 规则
```

## 2. 规则文件格式

每个 `.mdc` 文件使用 frontmatter：

```
---
description: 一句话说明规则用途
globs: 适用的文件通配符
alwaysApply: true/false
---

规则正文（Markdown），用「必须 / 建议」分级的勾选清单。
```

- `alwaysApply: true` 用于项目总规则与安全规则。
- `globs` 用于限定专项规则的作用文件（如 `assets/js/*.js`）。
- 正文要具体可执行，不写空泛口号。

## 3. 与 AGENTS.md 的关系

- 根目录 `AGENTS.md` 是最高优先级的行为契约。
- 本目录规则是它在 CodeBuddy 中的具体化，用于自动注入上下文。
- 冲突时以根目录 `AGENTS.md` 的「不可协商项」为准。
- 新增规约时同时更新根 `AGENTS.md` 与对应 `.mdc` 规则，保持同步。
