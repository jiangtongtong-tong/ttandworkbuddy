/**
 * 线上数据定期备份（零依赖）
 * 用法：
 *   BALANCE_ADMIN_PASS='你的管理员密码' npm run backup:data
 *   BALANCE_BASE=https://balance-health-hub.app.workbuddy.host \
 *   BALANCE_SHARECODE=QQ2YNYZ23S BALANCE_ADMIN_PASS='...' npm run backup:data
 * 输出：backups/data-YYYYMMDD-HHmm/（含 SHA-256 清单；不入库）
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const BASE = (process.env.BALANCE_BASE || 'https://balance-health-hub.app.workbuddy.host').replace(/\/+$/, '');
const SC = process.env.BALANCE_SHARECODE || 'QQ2YNYZ23S';
const ADMIN_USER = process.env.BALANCE_ADMIN_USER || 'gly';
function adminPassword() {
  if (process.env.BALANCE_ADMIN_PASS) return process.env.BALANCE_ADMIN_PASS;
  const file = process.env.BALANCE_ADMIN_PASS_FILE;
  if (!file) return '';
  try {
    const line = fs.readFileSync(path.resolve(file), 'utf8').split(/\r?\n/).find(l => /^\s*GLY_PASS=/.test(l));
    return line ? line.replace(/^\s*GLY_PASS=/, '').trim() : '';
  } catch (_) { return ''; }
}
const ADMIN_PASS = adminPassword();
const OUT_BASE = process.env.BALANCE_BACKUP_DIR || path.join(ROOT, 'backups');

const STATIC_FILES = [
  'index.html', 'admin.html', 'report.html', 'server.js',
  'assets/js/inline-auth.js', 'assets/js/backend-client.js',
  'assets/js/session-guard.js', 'assets/js/app.js', 'assets/js/store.js',
  'assets/css/inline-auth.css', 'assets/css/style.css', 'assets/css/advanced.css'
];

const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const stamp = () => {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

async function req(rel, opts = {}) {
  const sep = rel.includes('?') ? '&' : '?';
  const url = `${BASE}/${rel.replace(/^\/+/, '')}${sep}sharecode=${encodeURIComponent(SC)}`;
  const headers = Object.assign({}, opts.headers || {});
  const r = await fetch(url, Object.assign({ redirect: 'manual' }, opts, { headers }));
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, body: buf, text: buf.toString('utf8') };
}

(async () => {
  const OUT = path.join(OUT_BASE, 'data-' + stamp());
  fs.mkdirSync(OUT, { recursive: true });
  const manifest = {
    createdAt: new Date().toISOString(),
    base: BASE,
    sharecode: SC,
    adminUser: ADMIN_USER,
    api: {},
    static: []
  };

  const health = await req('api/health');
  manifest.api.health = { status: health.status, sha256: sha(health.body), body: health.text };
  fs.writeFileSync(path.join(OUT, 'health.json'), health.text);
  console.log('API', health.status, 'api/health');

  if (!ADMIN_PASS) {
    console.warn('[backup] 未设置 BALANCE_ADMIN_PASS，跳过 data/db.json 全量数据快照；请传入管理员密码后重试。');
  } else {
    const login = await req('api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: ADMIN_USER, pass: ADMIN_PASS })
    });
    let obj = {};
    try { obj = JSON.parse(login.text); } catch (_) {}
    manifest.api.adminLogin = { status: login.status, ok: !!obj.ok, role: obj.user && obj.user.role, sha256: sha(login.body) };
    if (!obj.ok || !obj.token || obj.user.role !== 'admin') {
      throw new Error('管理员登录失败，无法获取 data/db.json 全量快照');
    }
    const auth = { 'x-balance-token': obj.token };
    for (const [name, rel] of [
      ['state', 'api/state'],
      ['admin-overview', 'api/admin/overview'],
      ['admin-pulse', 'api/admin/pulse']
    ]) {
      const r = await req(rel, { headers: auth });
      manifest.api[name] = { status: r.status, bytes: r.body.length, sha256: r.status === 200 ? sha(r.body) : null };
      fs.writeFileSync(path.join(OUT, name + '.json'), r.text);
      console.log('API', r.status, String(r.body.length).padStart(8), rel);
    }
  }

  for (const rel of STATIC_FILES) {
    const r = await req(rel);
    manifest.static.push({ path: rel, status: r.status, bytes: r.body.length, sha256: r.status === 200 ? sha(r.body) : null });
  }
  fs.writeFileSync(path.join(OUT, 'static-manifest.json'), JSON.stringify(manifest.static, null, 2) + '\n');
  fs.writeFileSync(path.join(OUT, 'backup-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(OUT, 'BACKUP-README.txt'), [
    'balance 线上数据备份',
    '时间: ' + manifest.createdAt,
    '来源: ' + BASE + '/?sharecode=' + SC,
    '',
    'state.json / admin-overview.json / admin-pulse.json: 线上 data/db.json 的全量业务视图（含账号哈希、帖子、订单、举报、审计日志）',
    'health.json: 后端版本与口令算法状态',
    'static-manifest.json: 核心静态资源的 HTTP 状态与 SHA-256',
    'backup-manifest.json: 本次备份总清单',
    '',
    '注意：快照含账号密码哈希与业务数据，仅作本机备份，请勿公开分享。'
  ].join('\n'));

  const okStatic = manifest.static.filter(f => f.status === 200).length;
  console.log('\nBACKUP DIR:', OUT);
  console.log('STATIC:', okStatic + '/' + manifest.static.length, '| DATA SNAPSHOT:', manifest.api.state ? manifest.api.state.status : 'skipped');
})().catch(e => { console.error('BACKUP FAILED:', e.message || e); process.exit(1); });
