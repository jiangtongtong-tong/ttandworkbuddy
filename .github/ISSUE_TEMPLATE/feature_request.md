---
name: 功能与工程改进
about: 提出新功能、工程规范或文档改进任务
title: "[FEAT] "
labels: enhancement
assignees: ''
---

## 背景与目标

要解决的问题、目标用户与预期价值。

## 范围与方案

- 涉及模块 / 文件：
- 关键交互或接口设计：
- 数据模型或权限影响（是否涉及 `data/db.json`、账号 / 角色）：

## 验收标准

- [ ] 主流程可用且有明确边界处理
- [ ] 同步更新相关 `AGENTS.md`、`docs/` 与 `README.md`
- [ ] 新增或更新单元测试，CI 双矩阵通过
- [ ] `npm run check:secrets` 与 `npm run security:scan` 0 告警

## 关联

- 关联评审项 / 规范条目（如 `review/08`、`review/09`）：
