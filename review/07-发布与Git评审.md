# 评审规范 07 · 发布与 Git

> 适用于任何上线或提交操作。本规范中【必须】项未满足即不得发布。

## 1. 发布前检查【必须】

- [ ] `npm test` 全绿。
- [ ] `npm run test:coverage` ≥ 50%。
- [ ] `node --check` 所有改动的 JS 文件通过。
- [ ] UI 改动已截图验收（无重叠 / 截断 / 错位）。
- [ ] 涉及 AI 的改动已做线上真实调用验证。
- [ ] 地图 Key 与明文密码未新增泄露；`npm run check:secrets`、`npm run security:scan` 通过。
- [ ] 用户已明确确认覆盖线上版本。
- [ ] 知道如何回滚（保留上一版文件或 git 提交）。

## 2. 发布流程【必须】

1. 在部署源目录完成修改与验证。
2. 同步改动到 Git 仓库目录（JS / CSS / HTML / 新增文件）。
3. 经用户确认后部署到现有应用（沿用 appId 与域名前缀，不新建应用）。
4. 线上验证：

```bash
# 校验脚本含新逻辑
curl -s "https://balance-ai-recipes.app.workbuddy.host/assets/js/app.js?sharecode=<分享码>" \
  | grep -o "新功能关键字"

# 校验 HTML 含新元素
curl -s "https://balance-ai-recipes.app.workbuddy.host/?sharecode=<分享码>" \
  | grep -o 'id="新元素id"'
```

5. 浏览器打开线上链接做最终验收。
6. 提交并推送 Git。
7. 更新工作记忆与文档。

## 3. Git 提交规范

- [ ] 提交信息用英文 imperative 语气，简述变更（如 `Add daily dashboard: calorie balance, weight trend and food diary`）。
- [ ] 一次提交只含一个主题；不混入无关文件。
- [ ] 提交前 `git status --short` 确认无意外文件（截图、临时文件、node_modules）。
- [ ] `.gitignore` 排除 `.workbuddy/`、`.wbapp_*.genie`、`node_modules/`、`*.log`。
- [ ] 推送失败（代理 502 / TLS 断开）时保留本地提交，重试不超过 3 次，如实报告未推送状态。

## 4. 同步一致性【必须】

- [ ] 部署源目录与 Git 仓库目录的 `assets/js/*.js`、`assets/css/style.css`、`assets/css/advanced.css`、`index.html` 内容一致。
- [ ] `cloud-config.js` 保持独立（两个目录各自的环境配置，不做全量覆盖）。
- [ ] 新增文件（docs / tests / review / AGENTS）同步到仓库目录。
- [ ] 用 `diff -q` 或 `git diff --stat` 确认同步结果。

```bash
diff -q <部署源>/assets/js/app.js <仓库>/assets/js/app.js
git -C <仓库> diff --stat
```

## 5. 回滚

- [ ] 线上出问题时，用上一版文件重新部署（覆盖回去）。
- [ ] 或用 `git revert <commit>` 生成反向提交后重新部署。
- [ ] 回滚后验证线上关键字恢复，通知用户。

## 6. 上线后验收清单

- [ ] 页面正常打开，无 JS 报错（Chrome headless dump-dom 检查）。
- [ ] 七个本地配图资源返回 200。
- [ ] 核心流程手动走一遍：计划 → 菜谱 → 拍照 / 补记 → 体重 → 打卡 → 社区。
- [ ] 旧缓存用户看到版本提示（如适用）。
- [ ] 移动端访问正常。

## 7. 发布记录模板

```markdown
### 发布记录 · <日期>

- 部署目录：<路径>
- 应用 ID / 域名：<id> / <prefix>
- 变更摘要：<要点>
- 验证：npm test <结果>；覆盖率 <数值>；线上关键字 <结果>
- Git 提交：<hash> <信息>；推送状态：<成功 / 失败原因>
- 回滚方案：<上一版文件 / 提交>
```
