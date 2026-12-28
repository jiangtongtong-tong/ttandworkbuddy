# balance 安全扫描结果报告

> 工具：`balance security-scan v1.0.1`（`scripts/security-scan.js`，零第三方依赖，纯静态读取）
> 扫描时间：2026-12-28T08:21:58.811Z
> Git HEAD：`1c3215a973c7461b1240d5341f79f7e4e0da1431`
> 扫描范围：已跟踪文件 173 个，其中代码/配置/模板 112 个纳入成分与密钥核查，105 个纳入 SAST/提示词注入分析
> 排除项：第三方打包 SDK、构建期生成的 `*-data.js`、扫描器规则脚本自身、`dist/` / `build/` / `node_modules/`

## 0. 汇总

| 严重度 | 告警数 |
| --- | ---: |
| 高危 | 0 |
| 中危 | 0 |
| 低危 | 0 |
| **合计** | **0** |

## 1. SAST（静态应用安全测试）

引擎：内置静态规则集（SAST-001 动态代码执行、SAST-002 document.write 注入面、SAST-003 用户输入直写 innerHTML、SAST-004 非 TLS 外部链接、SAST-005 新窗口缺少 noopener、SAST-006 SQL 语句拼接）；范围：105 个源码文件。

> 未发现告警。


## 2. SCA（软件成分分析）

引擎：依赖清单 + 外链资源 + vendored 产物哈希核查；npm 运行时/开发依赖 0 个，锁文件：不存在（零依赖项目无需锁文件），外链资源 0 个。

| 组件 | 版本 | 来源 | 类型 | 附加信息 |
| --- | --- | --- | --- | --- |
| assets/js/workbuddy-cloud-sdk.js | bundled | vendored | 本地打包 SDK | 296ef128929a2327… |

> 未发现告警。


## 3. 密钥扫描

引擎一：`scripts/check-secrets.js --workspace`（真实执行退出码 0）；引擎二：内置密钥形态规则（SEC-001 ~ SEC-005，命中片段一律脱敏）。

> 未发现告警。


<details><summary>既有工具原始输出</summary>

```text
✓ 密钥检测通过：工作区 未发现疑似明文密钥。
```

</details>

## 4. 提示词注入扫描

引擎：AI 上下文与用户输入边界审计；识别到 2 个涉及提示词/大模型的文件，执行 6 项边界检查。

| 位置 | 检查项 | 结果 |
| --- | --- | --- |
| assets/js/app.js | system 提示词抗指令覆盖声明 | 通过 |
| assets/js/app.js | 用户输入长度上限 | 通过 |
| assets/js/coach-ui.js | system 提示词抗指令覆盖声明 | 通过 |
| assets/js/coach-ui.js | 用户输入长度上限 | 通过 |
| assets/js/coach-ui.js:206 | 模型输出 textContent 渲染 | 通过 |
| assets/js/coach-ui.js:209 | 模型输出 textContent 渲染 | 通过 |

> 未发现告警。


## 5. 修复记录与建议

- `assets/js/coach-ui.js`：系统提示词已声明角色边界与抗指令覆盖条款，用户输入在提交模型前按 `MAX_QUESTION_LEN = 500` 裁剪，模型输出统一 `textContent` 渲染，避免注入链式 XSS。
- `assets/js/app.js`：`VISION_SYSTEM_PROMPT` 与 `RECIPE_SYSTEM_PROMPT` 均补充抗指令覆盖条款，防止拍照识别/菜谱生成请求被用户输入劫持。
- 修复记录：加固前首次扫描真实命中 PI-001（3 处系统提示词缺抗注入声明）与 PI-002（教练用户输入无长度上限）；修复后复扫归零，详见 `git log`。
- `assets/js/community-cloud.js`：社区 UGC 字段统一 `.slice()` 长度限制，渲染层使用 `escapeHtml()`。
- `assets/js/local-config.js`：高德 Key 与云配置本地注入，已被 `.gitignore` 排除；公开仓库仅保留模板与公开 `publishableKey`。
- 详见 `docs/05-密钥轮换指南.md` 与 `review/02-安全与隐私.md`。

> 本报告由工具自动生成，含工具名、时间、扫描范围与告警明细；重新执行 `npm run security:scan` 可复现。
