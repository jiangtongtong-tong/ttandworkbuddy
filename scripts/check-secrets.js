#!/usr/bin/env node
/**
 * balance · 密钥泄露检测
 *
 * 目的：防止明文密钥再次进入公开仓库（工作区或 git 历史）。
 * 设计原则：
 *   - 绝不硬编码任何具体旧 Key 值——否则脚本本身成为新的泄露点与维护负担。
 *   - 只识别「形态」：32 位十六进制串（高德 Key / jscode 的典型形态）、
 *     以及 wbpk_ 后接长串（WorkBuddy publishableKey 形态）。
 *   - 允许白名单：publishableKey 按设计只出现在 cloud-config.js；
 *     压缩 SDK 产物不参与扫描（其中可能含无意义的十六进制片段）。
 *
 * 用法：
 *   node scripts/check-secrets.js              # 扫描工作区 + git 历史
 *   node scripts/check-secrets.js --workspace  # 只扫工作区（快）
 *   node scripts/check-secrets.js --history    # 只扫 git 历史
 *
 * 退出码：0 = 未发现；1 = 发现疑似明文密钥；2 = 运行错误。
 */
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const onlyWorkspace = args.includes('--workspace');
const onlyHistory = args.includes('--history');
const scanWorkspace = !onlyHistory || onlyWorkspace;
const scanHistory = !onlyWorkspace || onlyHistory;

// publishableKey 的设计位置；其他任何文件出现 wbpk_ 完整串都视为泄露。
const WBPK_ALLOWED = new Set(['assets/js/cloud-config.js']);
// 压缩产物：不扫描（误报源，且本项目规约禁止手改）。
const SKIP_FILES = new Set(['assets/js/workbuddy-cloud-sdk.js']);

// 32 位十六进制串：高德 Key / 安全密钥 jscode 的典型形态。
const HEX32 = /\b[a-fA-F0-9]{32}\b/g;
// publishableKey 形态：wbpk_ 后接 20 位以上的字母数字/下划线/连字符。
const WBPK = /wbpk_[A-Za-z0-9_-]{20,}/g;

function git(argsList) {
  try {
    return execFileSync('git', argsList, {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    });
  } catch (err) {
    // 非 git 仓库时给出明确提示，而不是静默跳过。
    if (err.code === 'ENOENT') throw new Error('未找到 git 命令');
    return '';
  }
}

function isRepo() {
  try {
    execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: ROOT, stdio: 'ignore' });
    return true;
  } catch (_) {
    return false;
  }
}

/** 在一段文本中收集命中，返回 [{line, col, text, rule}] */
function matchesIn(text, relPath) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const wbpkAllowed = WBPK_ALLOWED.has(relPath);
    for (const re of [HEX32, WBPK]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line)) !== null) {
        const isWbpk = m[0].startsWith('wbpk_');
        // publishableKey 形态：仅在允许文件中放行；其他文件一律命中。
        // 十六进制形态：任何位置都命中（正常业务代码不应出现 32 位裸十六进制）。
        if (isWbpk && wbpkAllowed) continue;
        hits.push({ line: i + 1, col: m.index + 1, text: m[0], rule: isWbpk ? 'publishableKey 出现在非白名单文件' : '32 位十六进制串（疑似高德 Key/jscode）' });
      }
    }
  });
  return hits;
}

const findings = [];

function scanWorkingTree() {
  // 已跟踪 + 未跟踪且未被忽略的文件：这些都是可能被 `git add -A` 提交进仓库的。
  // 被 .gitignore 忽略的文件（如 local-config.js、node_modules）不扫描——
  // 其中本就允许放真实 Key，且不会进入公开仓库。
  const tracked = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  for (const rel of tracked) {
    if (SKIP_FILES.has(rel)) continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    let stat;
    try { stat = fs.statSync(abs); } catch (_) { continue; }
    if (!stat.isFile()) continue;
    // 跳过明显二进制（含 NUL 字节）与超大文件。
    if (stat.size > 4 * 1024 * 1024) continue;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) continue;
    const hits = matchesIn(buf.toString('utf8'), rel);
    for (const h of hits) findings.push({ scope: '工作区', file: rel, ...h });
  }
}

function scanGitHistory() {
  // 单次 rev-list --objects 拿到全部历史 blob 与路径映射，再用单次 cat-file --batch 流式读取。
  // 相比「逐提交逐文件 git show」，既覆盖全部对象，又避免 Windows 下启动数千个子进程。
  const objects = git(['rev-list', '--objects', '--all']).split(/\r?\n/).filter(Boolean);
  const blobPaths = new Map();
  for (const line of objects) {
    const sp = line.indexOf(' ');
    if (sp < 0) continue;
    const hash = line.slice(0, sp);
    const rel = line.slice(sp + 1).trim();
    if (rel && !blobPaths.has(hash)) blobPaths.set(hash, rel);
  }
  const hashes = Array.from(blobPaths.keys());
  if (!hashes.length) return;
  const batch = execFileSync('git', ['cat-file', '--batch'], {
    cwd: ROOT,
    input: Buffer.from(hashes.join('\n') + '\n'),
    maxBuffer: 128 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore']
  });
  let pos = 0;
  while (pos < batch.length) {
    const nl = batch.indexOf(0x0a, pos);
    if (nl < 0) break;
    const header = batch.slice(pos, nl).toString('utf8');
    pos = nl + 1;
    const parts = header.split(' ');
    if (parts.length < 3 || parts[1] !== 'blob') continue;
    const size = Number(parts[2]);
    if (!Number.isFinite(size) || size <= 0 || size > 4 * 1024 * 1024) {
      pos += Math.max(0, size) + 1;
      continue;
    }
    const content = batch.slice(pos, pos + size);
    pos += size + 1; // cat-file --batch 在每个对象后追加一个换行
    if (content.includes(0)) continue;
    const rel = blobPaths.get(parts[0]) || '(历史对象)';
    if (SKIP_FILES.has(rel)) continue;
    const hits = matchesIn(content.toString('utf8'), rel);
    for (const h of hits) findings.push({ scope: '历史', file: `${rel} @ ${parts[0].slice(0, 7)}`, ...h });
  }
}

function main() {
  if (!isRepo()) {
    console.error('✗ 当前目录不是 git 仓库，无法执行密钥检测。');
    process.exit(2);
  }
  if (scanWorkspace) scanWorkingTree();
  if (scanHistory) scanGitHistory();

  const scopeText = [scanWorkspace && '工作区', scanHistory && 'git 历史'].filter(Boolean).join(' + ');
  if (findings.length === 0) {
    console.log(`✓ 密钥检测通过：${scopeText} 未发现疑似明文密钥。`);
    process.exit(0);
  }

  console.error(`✗ 发现 ${findings.length} 处疑似明文密钥（${scopeText}）：\n`);
  const seen = new Set();
  for (const f of findings) {
    const key = `${f.scope}|${f.file}|${f.line}|${f.text}`;
    if (seen.has(key)) continue; // 历史中同一处会跨提交重复，去重展示。
    seen.add(key);
    console.error(`  [${f.scope}] ${f.file}:${f.line}:${f.col}  ${f.rule}`);
    console.error(`      ${f.text.slice(0, 64)}${f.text.length > 64 ? '…' : ''}`);
  }
  console.error('\n处理建议：立即从源码移除明文值 → 在服务商控制台轮换该密钥 → 确认历史已清理。');
  console.error('详见 docs/05-密钥轮换指南.md。');
  process.exit(1);
}

main();
