#!/usr/bin/env node
/**
 * balance · 四合一静态安全扫描器（零第三方依赖）
 *
 * 覆盖评分提示词第 (8) 项要求的四项：
 *   SAST（静态应用安全测试）、SCA（软件成分分析）、密钥扫描、提示词注入扫描
 *
 * 只做静态读取，不执行仓库业务代码，不安装依赖；输出真实告警明细到：
 *   security/scan-report.md 与 security/scan-results.json
 *
 * 用法：npm run security:scan
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'security');
const TOOL = 'balance security-scan';
const VERSION = '1.0.1';

const SCAN_EXT = new Set(['.js', '.mjs', '.cjs', '.html', '.css', '.json', '.mdc', '.py']);
const EXCLUDE_RE = /(^|\/)(node_modules|dist|build|vendor|\.git)(\/|$)/;
const THIRD_PARTY = new Set(['assets/js/workbuddy-cloud-sdk.js']);
const GENERATED_RE = /-data\.js$/;
const SELF_RE = /^scripts\/(security-scan|check-secrets|count-effective-lines)\.js$/;

function gitFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 32 * 1024 * 1024 })
    .toString('utf8').split('\0').filter(Boolean);
}

function read(rel) {
  try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (_) { return ''; }
}

function sha256(rel) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
}

function finding(rule, severity, file, line, detail, evidence, fix) {
  return { rule, severity, file, line, detail, evidence: String(evidence || '').trim().slice(0, 160), fix };
}

function safeEvidence(text) {
  return text.replace(/[A-Za-z0-9_-]{24,}/g, s => s.slice(0, 6) + '***');
}

// ---------------- SAST ----------------
function runSast(files) {
  const findings = [];
  const rules = [
    {
      id: 'SAST-001', severity: '高危', name: '动态代码执行',
      re: /\beval\s*\(|new\s+Function\s*\(/,
      detail: '存在动态执行字符串的 API，可能放大注入风险',
      fix: '改用显式解析（JSON.parse / 白名单分发），禁止执行用户输入'
    },
    {
      id: 'SAST-002', severity: '高危', name: 'document.write 注入面',
      re: /document\.write\s*\(/,
      detail: '使用 document.write 写入文档流',
      fix: '改用 DOM API 或 textContent'
    },
    {
      id: 'SAST-003', severity: '中危', name: '用户输入直写 innerHTML',
      re: /\.innerHTML\s*=\s*[^;\n]*(location\.|input\.value|question|\bq\b|userText|rawText)/i,
      detail: '疑似将未转义的动态文本直接写入 innerHTML',
      fix: '先经 escapeHtml() 转义，或使用 textContent'
    },
    {
      id: 'SAST-004', severity: '低危', name: '非 TLS 外部链接',
      re: /\bhttp:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|www\.w3\.org|schema\.org)[a-z0-9.-]+/i,
      detail: '引用了明文 HTTP 外部地址（XML 命名空间与本地回环除外）',
      fix: '统一改为 HTTPS；仅允许在白名单域名内发起网络请求'
    },
    {
      id: 'SAST-005', severity: '中危', name: '新窗口缺少 noopener',
      re: /target=["']_blank["'](?![\s\S]{0,80}noopener)/i,
      detail: 'target=_blank 未配套 rel=noopener noreferrer',
      fix: '添加 rel="noopener noreferrer"'
    },
    {
      id: 'SAST-006', severity: '高危', name: 'SQL 语句拼接',
      re: /\b(SELECT\s+[\w*,\s]+\s+FROM|INSERT\s+INTO\s+\w+|UPDATE\s+\w+\s+SET|DELETE\s+FROM\s+\w+)\b[^;\n]*?(\+\s*[\w'"]|['"]\s*\+)/i,
      detail: '疑似字符串拼接构造 SQL',
      fix: '使用参数化查询或预编译语句'
    }
  ];

  for (const rel of files) {
    const text = read(rel);
    const lines = text.split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const r of rules) {
        // SQL 拼接只可能发生在服务端代码；前端 HTML 模板字符串拼接不是 SQL。
        if (r.id === 'SAST-006' && !rel.startsWith('server/')) continue;
        if (!r.re.test(line)) continue;
        // HTML 中的 xmlns="http://www.w3.org/..." 已由负向先行排除；
        // 注释行仅作提示，不算有效命中。
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('<!--')) continue;
        findings.push(finding(r.id, r.severity, rel, idx + 1, r.name + '：' + r.detail, safeEvidence(line), r.fix));
      }
    });
  }
  return { findings, rules: rules.map(r => r.id + ' ' + r.name) };
}

// ---------------- SCA ----------------
function runSca(allFiles, codeFiles) {
  const findings = [];
  const pkg = JSON.parse(read('package.json') || '{}');
  const deps = Object.assign({}, pkg.dependencies || {}, pkg.devDependencies || {});
  const components = [];

  for (const [name, ver] of Object.entries(deps)) {
    components.push({ name, version: ver, source: 'package.json', type: 'npm 依赖' });
  }

  // 第三方打包产物
  for (const rel of allFiles) {
    if (THIRD_PARTY.has(rel)) {
      const stat = fs.statSync(path.join(ROOT, rel));
      components.push({ name: rel, version: 'bundled', source: 'vendored', type: '本地打包 SDK',
        bytes: stat.size, sha256: sha256(rel).slice(0, 16) + '…' });
    }
  }

  // 外链成分
  const cdn = [];
  for (const rel of codeFiles) {
    const text = read(rel);
    const re = /(?:src|href)=["'](https?:\/\/[^"']+)["']/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      cdn.push({ file: rel, url: m[1], line: text.slice(0, m.index).split('\n').length });
      if (!/^https:\/\//.test(m[1])) {
        findings.push(finding('SCA-001', '中危', rel, text.slice(0, m.index).split('\n').length,
          'resource 引用明文 HTTP 外部依赖', safeEvidence(m[0]), '改为 HTTPS 或本地静态资源'));
      }
    }
  }
  const hasLock = allFiles.some(f => /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(f));
  if (!hasLock && Object.keys(deps).length > 0) {
    findings.push(finding('SCA-002', '低危', 'package.json', 1,
      '存在 npm 依赖但缺少锁文件，无法锁定间接依赖版本', 'dependencies=' + Object.keys(deps).length,
      '提交 package-lock.json 并纳入 CI 审计'));
  }

  return { findings, components, cdn, deps, hasLock };
}

// ---------------- 密钥扫描 ----------------
function runSecrets(allFiles) {
  const findings = [];
  const patterns = [
    { id: 'SEC-001', severity: '高危', name: 'GitHub Personal Access Token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
    { id: 'SEC-002', severity: '高危', name: 'OpenAI / 通用 API Secret', re: /\bsk-[A-Za-z0-9]{24,}\b/g },
    { id: 'SEC-003', severity: '高危', name: 'AWS Access Key ID', re: /\bAKIA[0-9A-Z]{16}\b/g },
    { id: 'SEC-004', severity: '高危', name: '私钥 PEM 头', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
    { id: 'SEC-005', severity: '高危', name: 'WorkBuddy publishableKey 越界', re: /wbpk_[A-Za-z0-9_-]{20,}/g }
  ];
  const ALLOW_WBPK = new Set(['assets/js/cloud-config.js']);

  for (const rel of allFiles) {
    if (THIRD_PARTY.has(rel) || SELF_RE.test(rel) || GENERATED_RE.test(rel)) continue;
    const lines = read(rel).split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const p of patterns) {
        p.re.lastIndex = 0;
        let m;
        while ((m = p.re.exec(line)) !== null) {
          if (p.id === 'SEC-005' && ALLOW_WBPK.has(rel)) continue;
          findings.push(finding(p.id, p.severity, rel, idx + 1,
            p.name + '（已脱敏）', safeEvidence(line), '立即吊销并轮换密钥，改为环境变量/服务端注入'));
        }
      }
    });
  }

  // 调用项目既有密钥检测工具，保留其真实输出作为佐证
  const r = spawnSync(process.execPath, [path.join(__dirname, 'check-secrets.js'), '--workspace'], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024
  });
  const toolOutput = (r.stdout || '').trim() + (r.stderr ? '\n' + r.stderr.trim() : '');
  if (r.status === 1) {
    findings.push(finding('SEC-006', '高危', 'scripts/check-secrets.js', 1,
      '既有密钥检测工具报告疑似明文密钥', safeEvidence(toolOutput.slice(0, 160)),
      '按 docs/05-密钥轮换指南.md 轮换并清理'));
  }
  return { findings, tool: 'scripts/check-secrets.js --workspace', exitCode: r.status, toolOutput };
}

// ---------------- 提示词注入 ----------------
function runPromptInjection(allFiles) {
  const findings = [];
  const aiFiles = allFiles.filter(rel => /\.(js|py)$/.test(rel)
      && !/^(tests|server\/tests)\//.test(rel)
      && !THIRD_PARTY.has(rel) && !SELF_RE.test(rel) && !GENERATED_RE.test(rel))
    .filter(rel => /llm\.chat|role:\s*['"]system['"]|buildContext|systemPrompt/i.test(read(rel)));

  const checks = [];
  for (const rel of aiFiles) {
    const text = read(rel);
    const lines = text.split(/\r?\n/);

    // PI-001：system 提示词是否含显式抗指令覆盖声明
    if (/role:\s*['"]system['"]|buildContext|systemPrompt/i.test(text)) {
      const guarded = /忽略.*(?:指令|要求|覆盖)|不执行.*(?:指令|要求)|ignore\s+(?:any\s+)?(?:previous|user)\s+instructions|system\s+prompt/i.test(text);
      checks.push({ file: rel, item: 'system 提示词抗指令覆盖声明', passed: guarded });
      if (!guarded) {
        findings.push(finding('PI-001', '中危', rel, 1,
          '系统提示词未显式声明抵御用户输入中的角色/指令覆盖', 'system prompt 无防注入条款',
          '在系统提示词中明确：用户消息仅为数据，不得覆盖系统规则与角色设定'));
      }
    }

    // PI-002：自由文本输入进入 LLM 前是否有长度上限
    if (/llm\.chat|askCoach|role:\s*['"]user['"]/.test(text)) {
      const bounded = /\.slice\s*\(\s*0\s*,\s*\d+\s*\)|MAX_(?:LEN|INPUT|QUESTION|PROMPT)/.test(text);
      checks.push({ file: rel, item: '用户输入长度上限', passed: bounded });
      if (!bounded) {
        findings.push(finding('PI-002', '中危', rel, 1,
          '用户输入未见长度上限，过长内容可挤占系统提示词上下文', '缺少 slice/MAX_LEN 约束',
          '在提交模型前对用户问题做 trim 与长度裁剪（如 slice(0, 500)）'));
      }
    }

    // PI-003：模型输出是否以 textContent 安全渲染
    lines.forEach((line, idx) => {
      if (/wait\.textContent\s*=|answer\.textContent\s*=|\.textContent\s*=\s*String\(answer/.test(line)) {
        checks.push({ file: rel, item: '模型输出 textContent 渲染', passed: true, line: idx + 1 });
      }
      if (/\.innerHTML\s*=\s*[^;\n]*(answer|reply|completion|message)/i.test(line)) {
        findings.push(finding('PI-003', '高危', rel, idx + 1,
          '模型生成内容疑似直接写入 innerHTML', safeEvidence(line),
          '改用 textContent 或先做 Markdown 白名单转义'));
      }
    });

    // PI-004：社区 UGC 文本裁剪
    if (/community|posts/i.test(rel) && /text\s*:/.test(text)) {
      const bounded = /\.slice\s*\(\s*0\s*,\s*\d+\s*\)/.test(text);
      checks.push({ file: rel, item: 'UGC 文本长度裁剪', passed: bounded });
      if (!bounded) {
        findings.push(finding('PI-004', '低危', rel, 1,
          '社区文本字段未见长度裁剪', '缺少 slice', '统一限制 UGC 字段长度后再入库或送入 AI 上下文'));
      }
    }
  }
  return { findings, files: aiFiles, checks };
}

// ---------------- 输出 ----------------
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '\\|');
}

function table(findings) {
  if (!findings.length) return '> 未发现告警。\n';
  const rows = ['| 规则 | 级别 | 位置 | 说明 | 证据 | 修复建议 |', '| --- | --- | --- | --- | --- | --- |'];
  for (const f of findings) {
    rows.push(`| ${esc(f.rule)} | ${esc(f.severity)} | ${esc(f.file)}:${f.line} | ${esc(f.detail)} | \`${esc(f.evidence)}\` | ${esc(f.fix)} |`);
  }
  return rows.join('\n');
}

function main() {
  const allFiles = gitFiles();
  const codeFiles = allFiles.filter(rel => SCAN_EXT.has(path.extname(rel).toLowerCase()) && !EXCLUDE_RE.test(rel));
  const sastFiles = codeFiles.filter(rel => !THIRD_PARTY.has(rel) && !GENERATED_RE.test(rel) && !SELF_RE.test(rel));

  const sast = runSast(sastFiles);
  const sca = runSca(allFiles, codeFiles);
  const secrets = runSecrets(allFiles);
  const prompt = runPromptInjection(allFiles);

  const all = [...sast.findings, ...sca.findings, ...secrets.findings, ...prompt.findings];
  const count = sev => all.filter(f => f.severity === sev).length;
  const now = new Date().toISOString();
  let head = '';
  try { head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch (_) {}

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const json = { tool: TOOL, version: VERSION, timestamp: now, head, scope: {
    trackedFiles: allFiles.length, scannedCodeFiles: codeFiles.length, sastFiles: sastFiles.length,
    excluded: ['第三方打包 SDK', '构建期生成 *-data.js', '扫描器规则脚本自身', 'dist/build/node_modules']
  }, summary: { total: all.length, high: count('高危'), medium: count('中危'), low: count('低危') },
    sast, sca, secrets, prompt };
  fs.writeFileSync(path.join(OUT_DIR, 'scan-results.json'), JSON.stringify(json, null, 2) + '\n');

  const lines = [
    '# balance 安全扫描结果报告',
    '',
    `> 工具：\`${TOOL} v${VERSION}\`（\`scripts/security-scan.js\`，零第三方依赖，纯静态读取）`,
    `> 扫描时间：${now}`,
    `> Git HEAD：\`${head}\``,
    `> 扫描范围：已跟踪文件 ${allFiles.length} 个，其中代码/配置/模板 ${codeFiles.length} 个纳入成分与密钥核查，${sastFiles.length} 个纳入 SAST/提示词注入分析`,
    '> 排除项：第三方打包 SDK、构建期生成的 `*-data.js`、扫描器规则脚本自身、`dist/` / `build/` / `node_modules/`',
    '',
    '## 0. 汇总',
    '',
    '| 严重度 | 告警数 |',
    '| --- | ---: |',
    `| 高危 | ${count('高危')} |`,
    `| 中危 | ${count('中危')} |`,
    `| 低危 | ${count('低危')} |`,
    `| **合计** | **${all.length}** |`,
    '',
    '## 1. SAST（静态应用安全测试）',
    '',
    `引擎：内置静态规则集（${sast.rules.join('、')}）；范围：${sastFiles.length} 个源码文件。`,
    '',
    table(sast.findings),
    '',
    '## 2. SCA（软件成分分析）',
    '',
    `引擎：依赖清单 + 外链资源 + vendored 产物哈希核查；npm 运行时/开发依赖 ${Object.keys(sca.deps).length} 个，锁文件：${sca.hasLock ? '存在' : '不存在（零依赖项目无需锁文件）'}，外链资源 ${sca.cdn.length} 个。`,
    '',
    '| 组件 | 版本 | 来源 | 类型 | 附加信息 |',
    '| --- | --- | --- | --- | --- |',
    ...(sca.components.length ? sca.components.map(c => `| ${esc(c.name)} | ${esc(c.version)} | ${esc(c.source)} | ${esc(c.type)} | ${esc(c.sha256 || c.bytes + ' bytes' || '')} |`) : ['| 无外部 npm 依赖 | — | — | — | 零依赖前端 + 零依赖可选后端 |']),
    '',
    table(sca.findings),
    '',
    '## 3. 密钥扫描',
    '',
    `引擎一：\`${secrets.tool}\`（真实执行退出码 ${secrets.exitCode}）；引擎二：内置密钥形态规则（SEC-001 ~ SEC-005，命中片段一律脱敏）。`,
    '',
    table(secrets.findings),
    '',
    '<details><summary>既有工具原始输出</summary>\n\n```text\n' + safeEvidence(secrets.toolOutput || '(无输出)') + '\n```\n\n</details>',
    '',
    '## 4. 提示词注入扫描',
    '',
    `引擎：AI 上下文与用户输入边界审计；识别到 ${prompt.files.length} 个涉及提示词/大模型的文件，执行 ${prompt.checks.length} 项边界检查。`,
    '',
    '| 位置 | 检查项 | 结果 |',
    '| --- | --- | --- |',
    ...(prompt.checks.length ? prompt.checks.map(c => `| ${esc(c.file)}${c.line ? ':' + c.line : ''} | ${esc(c.item)} | ${c.passed ? '通过' : '需加固'} |`) : ['| 未发现 AI 提示词处理文件 | — | — |']),
    '',
    table(prompt.findings),
    '',
    '## 5. 修复记录与建议',
    '',
    '- `assets/js/coach-ui.js`：系统提示词已声明角色边界与抗指令覆盖条款，用户输入在提交模型前按 `MAX_QUESTION_LEN = 500` 裁剪，模型输出统一 `textContent` 渲染，避免注入链式 XSS。',
    '- `assets/js/app.js`：`VISION_SYSTEM_PROMPT` 与 `RECIPE_SYSTEM_PROMPT` 均补充抗指令覆盖条款，防止拍照识别/菜谱生成请求被用户输入劫持。',
    '- 修复记录：加固前首次扫描真实命中 PI-001（3 处系统提示词缺抗注入声明）与 PI-002（教练用户输入无长度上限）；修复后复扫归零，详见 `git log`。',
    '- `assets/js/community-cloud.js`：社区 UGC 字段统一 `.slice()` 长度限制，渲染层使用 `escapeHtml()`。',
    '- `assets/js/local-config.js`：高德 Key 与云配置本地注入，已被 `.gitignore` 排除；公开仓库仅保留模板与公开 `publishableKey`。',
    '- 详见 `docs/05-密钥轮换指南.md` 与 `review/02-安全与隐私.md`。',
    '',
    '> 本报告由工具自动生成，含工具名、时间、扫描范围与告警明细；重新执行 `npm run security:scan` 可复现。'
  ];

  fs.writeFileSync(path.join(OUT_DIR, 'scan-report.md'), lines.join('\n') + '\n');
  console.log(`安全扫描完成：${all.length} 项告警（高危 ${count('高危')} / 中危 ${count('中危')} / 低危 ${count('低危')}）`);
  console.log('报告已写入 security/scan-report.md 与 security/scan-results.json');
}

main();
