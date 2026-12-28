#!/usr/bin/env node
/**
 * 评审口径有效代码行数统计（只读）
 *
 * 排除：空行、纯注释行、第三方打包 SDK、构建期生成的数据模块、
 *       dist/ build/ node_modules/ *.min.* 与锁文件。
 * 输出 Markdown 表格，可直接作为 review/08 的取证材料。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.css', '.html', '.json', '.mdc', '.py']);

function isExcluded(rel) {
  const p = rel.replace(/\\/g, '/');
  if (/(^|\/)(node_modules|dist|build|vendor)(\/|$)/.test(p)) return '生成物/依赖目录';
  if (/\.min\./i.test(p)) return '压缩产物';
  if (/(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|pnpm-lock\.yml)$/.test(p)) return '锁文件';
  if (/(^|\/)workbuddy-cloud-sdk\.js$/.test(p)) return '第三方打包 SDK';
  if (/-data\.js$/.test(p)) return '构建期生成数据模块';
  return '';
}

function countEffective(rel, text) {
  const lines = text.split(/\r?\n/);
  let inBlock = false;
  let effective = 0;
  let blank = 0;
  let comment = 0;
  const isHtml = rel.endsWith('.html');
  const isJsLike = /\.(js|mjs|cjs|css|mdc)$/.test(rel);
  const isPy = rel.endsWith('.py');

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { blank++; continue; }
    if (isHtml) {
      if (inBlock) { comment++; if (line.includes('-->')) inBlock = false; continue; }
      if (line.startsWith('<!--')) { comment++; if (!line.includes('-->')) inBlock = true; continue; }
    } else if (isJsLike) {
      if (inBlock) { comment++; if (line.includes('*/')) inBlock = false; continue; }
      if (line.startsWith('/*')) { comment++; if (!line.includes('*/')) inBlock = true; continue; }
      if (line.startsWith('//') || line.startsWith('*')) { comment++; continue; }
    } else if (isPy) {
      if (line.startsWith('#')) { comment++; continue; }
    }
    effective++;
  }
  return { effective, blank, comment, total: lines.length };
}

function main() {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, maxBuffer: 32 * 1024 * 1024 })
    .toString('utf8').split('\0').filter(Boolean);

  const byExt = new Map();
  const excluded = new Map();
  let effective = 0, blank = 0, comment = 0, fileCount = 0, generated = 0;

  for (const rel of files) {
    const ext = path.extname(rel).toLowerCase();
    if (!CODE_EXT.has(ext)) continue;
    let text;
    try { text = fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
    catch (_) { continue; } // 已删除但尚未从索引移除的文件
    const reason = isExcluded(rel);
    if (reason) {
      const n = text.split(/\r?\n/).length;
      excluded.set(reason, (excluded.get(reason) || 0) + n);
      if (reason === '构建期生成数据模块') generated += n;
      continue;
    }
    const r = countEffective(rel, text);
    effective += r.effective; blank += r.blank; comment += r.comment;
    fileCount++;
    byExt.set(ext, (byExt.get(ext) || 0) + r.effective);
  }

  const tier = effective < 10000 ? '<1 万行（最高 5 分）'
    : effective < 20000 ? '1~2 万行（最高 8 分）'
      : '≥2 万行（最高 10 分）';

  console.log('# 有效代码行数统计（评审口径）\n');
  console.log(`- 统计命令：\`npm run count:lines\`（脚本 \`scripts/count-effective-lines.js\`）`);
  console.log(`- 统计范围：\`git ls-files\` 中的代码/样式/模板/配置/规则文件，共 ${fileCount} 个纳入统计`);
  console.log(`- 排除口径：空行 ${blank} 行、纯注释 ${comment} 行；第三方 SDK、构建期生成数据模块、dist/build/node_modules、*.min.*、锁文件全部排除\n`);
  console.log('| 类型 | 有效行数 |');
  console.log('| --- | ---: |');
  for (const [ext, n] of [...byExt.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`| ${ext} | ${n} |`);
  }
  console.log(`| **合计（有效代码行）** | **${effective}** |\n`);
  console.log('## 排除项明细\n');
  console.log('| 排除原因 | 原始行数 |');
  console.log('| --- | ---: |');
  for (const [reason, n] of [...excluded.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`| ${reason} | ${n} |`);
  }
  console.log(`\n> 生成数据模块 ${generated} 行不计入有效代码；若含生成数据则总行数为 ${effective + generated}。`);
  console.log(`> 按评分提示词第 (1) 项档位：**${tier}**。`);
}

main();
