/**
 * 覆盖率报告生成器
 * ------------------------------------------------------------------
 * 用法：node tests/coverage-report.js
 * 流程：设置 NODE_V8_COVERAGE → 子进程运行全部 node:test → 解析 V8 覆盖率 JSON
 *      → 只统计 assets/js/*.js（生产源码，不含测试自身）→ 输出行覆盖率表格。
 *
 * 为什么需要自己写：node --test --experimental-test-coverage 不统计 vm.runInContext
 * 加载的脚本，而本项目源码是浏览器 IIFE，必须用 vm 沙箱加载。V8 原生覆盖率本身
 * 会记录这些脚本（我们给 runInContext 传了真实 filename），这里做汇总与展示。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'assets', 'js');
const COVERAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'balance-cov-'));

/**
 * V8 的 ranges 是嵌套的：最外层 IIFE 只要执行过就 count>0，但它覆盖了整个文件，
 * 不能据此认为所有行都执行了。这里按 istanbul 的思路取「包含该位置的最内层 range」
 * 的 count 作为该位置的真实执行情况。
 */
function buildRangeIndex(ranges) {
  return ranges
    .map(r => ({ s: r.startOffset, e: r.endOffset - 1, count: r.count, span: r.endOffset - r.startOffset }))
    .sort((a, b) => a.span - b.span); // 小的在前，命中第一个即最内层
}

function isOffsetCovered(index, offset) {
  for (const r of index) {
    if (r.s <= offset && offset <= r.e) return r.count > 0;
  }
  return false;
}

/** 计算单个文件的行覆盖率：同一行在任一测试进程里被执行过即算覆盖 */
function lineCoverage(file, perProcessRanges) {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const starts = [];
  let offset = 0;
  for (const line of lines) { starts.push(offset); offset += line.length + 1; }

  const indexes = perProcessRanges.map(buildRangeIndex);
  let executable = 0, covered = 0;
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    // 排除整行注释（块注释的续行以 * 开头）
    if (line.startsWith('//') || line.startsWith('/*') || line.startsWith('*')) return;
    executable++;
    const start = starts[i];
    const samples = [start, start + Math.floor(raw.length / 2), start + Math.max(0, raw.length - 1)];
    if (indexes.some(index => samples.some(p => isOffsetCovered(index, p)))) covered++;
  });
  return { executable, covered, percent: executable ? (covered / executable) * 100 : 100 };
}

/**
 * 每个测试进程会生成独立的 coverage JSON，同一脚本在不同进程里的执行范围不同。
 * 必须按进程分别保留 ranges，最后按行取并集；直接跨进程合并会在同一 offset 上
 * 同时存在 count=0 与 count>0 的最内层 range，导致覆盖率随机波动。
 */
function collect() {
  const files = fs.readdirSync(COVERAGE_DIR).filter(f => f.endsWith('.json'));
  const byFile = new Map();
  for (const f of files) {
    let json;
    try { json = JSON.parse(fs.readFileSync(path.join(COVERAGE_DIR, f), 'utf8')); }
    catch (e) { continue; }
    const perProcess = new Map();
    for (const entry of json.result || []) {
      const url = entry.url || '';
      if (!url.includes('assets/js/')) continue;
      const name = path.basename(url.split('?')[0]);
      if (!perProcess.has(name)) perProcess.set(name, []);
      for (const fn of entry.functions || []) {
        perProcess.get(name).push(...(fn.ranges || []));
      }
    }
    for (const [name, ranges] of perProcess) {
      if (!byFile.has(name)) byFile.set(name, []);
      byFile.get(name).push(ranges);
    }
  }
  return byFile;
}

function main() {
  const testFiles = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js'));
  console.log('运行测试：' + testFiles.map(f => 'tests/' + f).join('、'));
  const result = spawnSync(process.execPath, ['--test', ...testFiles.map(f => path.join(__dirname, f))], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { NODE_V8_COVERAGE: COVERAGE_DIR }),
    encoding: 'utf8'
  });
  process.stdout.write(result.stdout || '');
  if (result.status !== 0) {
    process.stderr.write(result.stderr || '');
    fs.rmSync(COVERAGE_DIR, { recursive: true, force: true });
    process.exit(result.status || 1);
  }

  const data = collect();
  const rows = [];
  // 配置文件与自动生成的静态数据模块（*-data.js）不计入覆盖率：
  // 它们不是可执行业务逻辑，数据正确性由构建期校验与数据完整性单测保障。
  const isSkipped = f => /^local-config/.test(f) || /-data\.js$/.test(f);
  for (const file of fs.readdirSync(SRC).filter(f => f.endsWith('.js') && !isSkipped(f)).sort()) {
    const ranges = data.get(file);
    const stat = ranges ? lineCoverage(path.join(SRC, file), ranges) : { executable: 0, covered: 0, percent: 0 };
    rows.push({ file, ...stat });
  }
  const totalExec = rows.reduce((s, r) => s + r.executable, 0);
  const totalCov = rows.reduce((s, r) => s + r.covered, 0);
  const total = totalExec ? (totalCov / totalExec) * 100 : 0;

  console.log('\n================ 生产源码行覆盖率（assets/js/*.js）================');
  console.log('文件'.padEnd(26) + '可执行行'.padStart(10) + '已覆盖'.padStart(10) + '覆盖率'.padStart(10));
  console.log('-'.repeat(56));
  for (const r of rows) {
    console.log(r.file.padEnd(26) + String(r.executable).padStart(10) +
      String(r.covered).padStart(10) + (r.percent.toFixed(1) + '%').padStart(10));
  }
  console.log('-'.repeat(56));
  console.log('合计'.padEnd(26) + String(totalExec).padStart(10) +
    String(totalCov).padStart(10) + (total.toFixed(1) + '%').padStart(10));
  console.log('==================================================================');

  fs.rmSync(COVERAGE_DIR, { recursive: true, force: true });
  if (total < 50) {
    console.error('\n覆盖率低于 50%，请补充测试。');
    process.exit(1);
  }
}

main();
