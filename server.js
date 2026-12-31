/**
 * balance · 轻量后端服务（零外部依赖）
 * 提供跨浏览器共享的账号、社区发言、商城订单、举报与管理审核数据。
 * 数据持久化到 data/db.json；密码采用 scrypt + 随机盐单向哈希存储（不可逆，管理员亦不可见明文）；
 * 登录态用服务端会话令牌校验，管理员权限在服务端强制校验。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const DATA_DIR = process.env.BALANCE_DATA_DIR ? path.resolve(process.env.BALANCE_DATA_DIR) : path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 3 * 1024 * 1024;
const HASH_PREFIX = 'scrypt$';
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function nowISO() { return new Date().toISOString(); }
function token() { return crypto.randomBytes(24).toString('hex'); }
function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 200); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }

/* ---------- 密码单向加密（scrypt + 16 字节随机盐） ---------- */
function hashPassword(pass) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(pass), salt, 64, SCRYPT_OPTS);
  return HASH_PREFIX + salt + '$' + derived.toString('hex');
}
function isHashed(v) { return typeof v === 'string' && v.indexOf(HASH_PREFIX) === 0; }
function verifyPassword(pass, stored) {
  if (typeof stored !== 'string') return false;
  if (isHashed(stored)) {
    const parts = stored.split('$');
    if (parts.length !== 3 || !/^[0-9a-f]+$/i.test(parts[1]) || !/^[0-9a-f]+$/i.test(parts[2])) return false;
    const derived = crypto.scryptSync(String(pass), parts[1], 64, SCRYPT_OPTS);
    const expected = Buffer.from(parts[2], 'hex');
    return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
  }
  // 兼容历史明文数据：仅在登录校验通过时用于自动迁移，绝不留存明文
  return String(pass) === stored;
}
/** 管理员可见的账号信息（绝不包含密码或密码哈希） */
function publicAccount(a) {
  return {
    name: a.name,
    role: a.role === 'admin' ? 'admin' : 'user',
    status: a.status || 'active',
    createdAt: a.createdAt || null,
    lastLoginAt: a.lastLoginAt || null,
    passwordProtected: true,
    passwordAlgo: 'scrypt',
    passwordUpdatedAt: a.passwordUpdatedAt || null
  };
}

// 内置账号引导口令：绝不使用硬编码弱口令；由 BOOTSTRAP_PASSWORD（≥8 位）或一次性随机强口令提供。
const LEGACY_WEAK_PASS = '123456';
const BOOTSTRAP_ENV = str(process.env.BOOTSTRAP_PASSWORD, 128);
if (BOOTSTRAP_ENV && BOOTSTRAP_ENV.length < 8) {
  console.error('[balance] BOOTSTRAP_PASSWORD 至少 8 位，服务拒绝启动（禁止弱口令）。');
  process.exit(1);
}
function randomStrongPass() {
  return 'B' + crypto.randomBytes(18).toString('base64url');
}
const BOOTSTRAP_SECRETS = {
  demo: BOOTSTRAP_ENV || randomStrongPass(),
  gly: BOOTSTRAP_ENV || randomStrongPass()
};
function printBootstrapNotice(accounts, reason) {
  console.warn('[balance] 安全提示：' + reason + '，以下为一次性初始口令（仅本次启动输出，不入库、不写日志）：');
  accounts.forEach(a => console.warn('[balance]   ' + a.name + ' => ' + a.pass));
  console.warn('[balance] 请登录后立即通过 POST /api/account/password 自助修改为自己的强密码。');
}

const SPORT_CATEGORIES = ['运动', 'help', 'tip', 'share'];

function defaultDB() {
  const at = nowISO();
  return {
    version: 3,
    accounts: {
      demo: { name: 'demo', pass: hashPassword(BOOTSTRAP_SECRETS.demo), role: 'user', status: 'active', createdAt: at, lastLoginAt: null, passwordUpdatedAt: at },
      gly: { name: 'gly', pass: hashPassword(BOOTSTRAP_SECRETS.gly), role: 'admin', status: 'active', createdAt: at, lastLoginAt: null, passwordUpdatedAt: at }
    },
    sessions: {},
    posts: [],
    orders: [],
    reports: [],
    hiddenPostIds: [],
    deletedPostIds: [],
    audit: []
  };
}

let db;
/** 启动时自动把历史明文密码迁移为 scrypt 哈希 */
function migrateAccounts() {
  let changed = false;
  Object.keys(db.accounts).forEach(k => {
    const a = db.accounts[k];
    if (!a || typeof a !== 'object') { delete db.accounts[k]; changed = true; return; }
    if (!isHashed(a.pass)) { a.pass = hashPassword(a.pass || ''); changed = true; }
    if (!a.passwordUpdatedAt) { a.passwordUpdatedAt = nowISO(); changed = true; }
    if (!a.status) { a.status = 'active'; changed = true; }
    if (a.role !== 'admin') { a.role = 'user'; changed = true; }
    a.name = k;
  });
  return changed;
}
/** 将历史饮食/运动两张帖子表合并为单一社区 posts，并统一分类标签 */
function migratePosts() {
  let changed = false;
  if (Array.isArray(db.sportPosts) && db.sportPosts.length) {
    db.sportPosts.forEach(row => {
      if (row && typeof row === 'object' && !db.posts.some(p => String(p.id) === String(row.id))) {
        row.category = '运动';
        row.board = 'community';
        db.posts.push(row);
        changed = true;
      }
    });
    delete db.sportPosts;
    changed = true;
  } else if ('sportPosts' in db) {
    delete db.sportPosts;
    changed = true;
  }
  const before = JSON.stringify(db.posts);
  db.posts.forEach(row => {
    if (!row || typeof row !== 'object') return;
    if (SPORT_CATEGORIES.indexOf(row.category) >= 0 || row.board === 'sport' || row.sport) row.category = '运动';
    else row.category = '饮食';
    row.board = 'community';
    stripSeedImagesFromRow(row);
  });
  if (JSON.stringify(db.posts) !== before) changed = true;
  return changed;
}
/** 启动时轮换仍在使用历史弱口令的内置账号；已自行改密的账号不受影响 */
function rotateLegacyBootstrapPasswords() {
  const rotated = [];
  ['demo', 'gly'].forEach(name => {
    const acc = db.accounts[name];
    if (acc && verifyPassword(LEGACY_WEAK_PASS, acc.pass)) {
      const fresh = BOOTSTRAP_ENV || randomStrongPass();
      acc.pass = hashPassword(fresh);
      acc.passwordUpdatedAt = nowISO();
      rotated.push({ name, pass: fresh });
    }
  });
  return rotated;
}
function loadDB() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      db = Object.assign(defaultDB(), parsed);
      // 确保内置账号始终存在（重新发布或数据重置后仍可登录）
      const base = defaultDB().accounts;
      Object.keys(base).forEach(k => { if (!db.accounts[k]) db.accounts[k] = base[k]; });
      const accChanged = migrateAccounts();
      const postChanged = migratePosts();
      const rotated = rotateLegacyBootstrapPasswords();
      if (accChanged || postChanged || rotated.length || parsed.version !== 3) { db.version = 3; saveDB(); }
      if (rotated.length && !BOOTSTRAP_ENV) printBootstrapNotice(rotated, '检测到内置账号仍在使用历史弱口令，已自动轮换为强随机口令');
    } else {
      db = defaultDB();
      saveDB();
      if (!BOOTSTRAP_ENV) printBootstrapNotice([{ name: 'demo', pass: BOOTSTRAP_SECRETS.demo }, { name: 'gly', pass: BOOTSTRAP_SECRETS.gly }], '首次初始化已为内置账号生成强随机口令');
    }
  } catch (e) {
    console.error('[balance] 数据库加载失败，使用初始数据：', e.message);
    db = defaultDB();
  }
}
function saveDB() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmp, DB_FILE);
  } catch (e) { console.error('[balance] 数据库保存失败：', e.message); }
}
function audit(actor, action, target, detail) {
  db.audit.unshift({ id: 'a' + Date.now() + Math.random().toString(36).slice(2, 6), actor, action, target: str(target, 120), detail: str(detail, 300), at: nowISO() });
  db.audit = db.audit.slice(0, 300);
}
function todayPrefix() { return nowISO().slice(0, 10); }
function lastEventAt() {
  const times = []
    .concat(db.reports.map(r => r.at || r.handledAt))
    .concat(db.orders.map(o => o.created_at || (o.timeline && o.timeline.length && o.timeline[o.timeline.length - 1].at)))
    .concat(Object.values(db.accounts).map(a => a.lastLoginAt))
    .concat(db.audit.map(a => a.at))
    .filter(Boolean).sort();
  return times.length ? times[times.length - 1] : nowISO();
}
function stats() {
  const today = todayPrefix();
  return {
    accounts: Object.keys(db.accounts).length,
    disabledAccounts: Object.values(db.accounts).filter(a => a.status === 'disabled').length,
    todayRegisters: Object.values(db.accounts).filter(a => a.name !== 'demo' && a.name !== 'gly' && String(a.createdAt || '').indexOf(today) === 0).length,
    posts: db.posts.length,
    orders: db.orders.length,
    pendingShip: db.orders.filter(o => o.status === 'paid' || !o.status).length,
    shipped: db.orders.filter(o => o.status === 'shipped').length,
    completed: db.orders.filter(o => o.status === 'completed').length,
    todayOrders: db.orders.filter(o => String(o.created_at || '').indexOf(today) === 0).length,
    reports: db.reports.length,
    pendingReports: db.reports.filter(r => r.status === 'pending').length,
    handledReports: db.reports.filter(r => r.status !== 'pending').length,
    todayReports: db.reports.filter(r => String(r.at || '').indexOf(today) === 0).length,
    audits: db.audit.length,
    lastEventAt: lastEventAt()
  };
}
/** 工作台动态流：举报、订单、审计合并按时间倒序，带模块跳转标识 */
function recentActivity(limit) {
  const rows = [];
  db.reports.slice(0, 80).forEach(r => rows.push({
    type: 'report', module: 'reports', at: r.handledAt || r.at,
    title: (r.status === 'pending' ? '新举报：' : '举报已处理：') + (r.reason || '社区举报'),
    detail: (r.title || '') + ' · 被举报人 ' + (r.author || '未知') + ' · 举报人 ' + (r.reporter || ''),
    badge: r.status === 'pending' ? '待处理' : '已处理'
  }));
  db.orders.slice(0, 80).forEach(o => rows.push({
    type: 'order', module: 'logistics', at: o.updated_at || o.created_at,
    title: (o.status === 'shipped' ? '订单已发货：' : o.status === 'completed' ? '订单已完成：' : '新订单：') + o.order_no,
    detail: (o.owner_name || '用户') + ' · ' + (o.items || []).map(i => i.name + '×' + (i.qty || 1)).join('、'),
    badge: o.status === 'paid' || !o.status ? '待发货' : o.status === 'shipped' ? '运输中' : '已完成'
  }));
  db.audit.slice(0, 80).forEach(a => rows.push({
    type: 'audit', module: 'audit', at: a.at,
    title: a.action + ' · ' + a.target,
    detail: a.detail || '', badge: '操作日志', actor: a.actor
  }));
  return rows.filter(x => x.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit || 14);
}

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8');
      const ct = String(req.headers['content-type'] || '');
      if (ct.indexOf('application/x-www-form-urlencoded') >= 0) {
        const out = {};
        new URLSearchParams(raw).forEach((v, k) => { out[k] = v; });
        return resolve(out);
      }
      try { resolve(JSON.parse(raw)); }
      catch (e) { reject(new Error('请求格式错误')); }
    });
    req.on('error', reject);
  });
}
function getToken(req) {
  // 优先使用应用自定义令牌头：线上分享码代理会占用并改写 Authorization 头
  const xt = str(req.headers['x-balance-token'] || '', 120);
  if (xt) return xt;
  const h = req.headers.authorization || '';
  if (h.indexOf('Bearer ') === 0) return h.slice(7).trim();
  return '';
}
function currentSession(req) {
  const t = getToken(req);
  if (!t) return null;
  const s = db.sessions[t];
  if (!s) return null;
  const acc = db.accounts[s.name];
  if (!acc || acc.status !== 'active') return null;
  return { token: t, name: s.name, role: acc.role === 'admin' ? 'admin' : 'user' };
}
function issueToken(name, role) {
  const t = token();
  db.sessions[t] = { name, role, at: Date.now() };
  const keys = Object.keys(db.sessions);
  if (keys.length > 500) keys.slice(0, keys.length - 500).forEach(k => delete db.sessions[k]);
  return t;
}
function requireAuth(req, res) {
  const s = currentSession(req);
  if (!s) { sendJSON(res, 401, { ok: false, code: 'unauthorized', msg: '请先登录' }); return null; }
  return s;
}
function requireAdmin(req, res) {
  const s = requireAuth(req, res);
  if (!s) return null;
  if (s.role !== 'admin') { sendJSON(res, 403, { ok: false, code: 'forbidden', msg: '仅管理员可执行此操作' }); return null; }
  return s;
}
function findOrder(orderNo) {
  return db.orders.find(o => String(o.order_no) === String(orderNo));
}
function postList() { return db.posts; }
function stripSeedImagesFromRow(row) {
  if (!row || typeof row !== 'object') return row;
  const isSeedImage = v => typeof v === 'string' &&
    (v.indexOf('local:') === 0 || /sport\/(morning-run|cycling|yoga-stretch|strength)/i.test(v));
  if (isSeedImage(row.image_path)) delete row.image_path;
  if (isSeedImage(row.cover)) delete row.cover;
  if (Array.isArray(row.gallery)) row.gallery = row.gallery.filter(x => !isSeedImage(x));
  return row;
}
function normalizeRow(row, categoryHint) {
  const x = stripSeedImagesFromRow(Object.assign({}, row || {}));
  if (!x.id) x.id = 'srv-' + Date.now() + Math.random().toString(36).slice(2, 7);
  const sport = SPORT_CATEGORIES.indexOf(x.category) >= 0 || x.board === 'sport' || !!x.sport || categoryHint === 'sport';
  x.category = sport ? '运动' : '饮食';
  x.board = 'community';
  return x;
}
/** 用户端离线种子帖 id 为 offline-s5，服务端存 s5；统一归一化避免处置失配 */
function postIdVariants(id) {
  const s = String(id == null ? '' : id).trim();
  if (!s) return [];
  const raw = s.replace(/^offline-/, '');
  return raw && raw !== s ? [s, raw] : [s];
}
function isRemovedPostId(id) {
  return postIdVariants(id).some(v => db.deletedPostIds.indexOf(v) >= 0);
}
function rowRemoved(row) {
  return !!row && (isRemovedPostId(row.id) || isRemovedPostId(row.rawId));
}
function addHiddenIds(row) {
  if (!row) return;
  postIdVariants(row.id).concat(postIdVariants(row.rawId)).forEach(v => {
    if (v && db.hiddenPostIds.indexOf(v) < 0) db.hiddenPostIds.push(v);
  });
}
function tombstonePost(row) {
  if (!row) return;
  postIdVariants(row.id).concat(postIdVariants(row.rawId)).forEach(v => {
    if (v && db.deletedPostIds.indexOf(v) < 0) db.deletedPostIds.push(v);
  });
  db.deletedPostIds = db.deletedPostIds.slice(-1000);
}
function findReportPost(r) {
  const list = postList();
  const ids = [].concat(postIdVariants(r.rawId), postIdVariants(r.postId));
  let i = list.findIndex(x =>
    ids.indexOf(String(x.id)) >= 0 ||
    postIdVariants(x.id).concat(postIdVariants(x.rawId)).some(v => ids.indexOf(v) >= 0)
  );
  if (i < 0 && r.title) {
    i = list.findIndex(x => String(x.title || (x.stats && x.stats.title) || '') === String(r.title) &&
      (!r.author || String(x.author || '') === String(r.author)));
  }
  if (i < 0 && r.content) {
    const probe = String(r.content || '').trim().slice(0, 24);
    if (probe.length >= 10) {
      i = list.findIndex(x => String(x.text || x.rawText || x.content || '').indexOf(probe) >= 0);
    }
  }
  return i;
}
function touchOrder(order, status, note, by) {
  order.status = status;
  order.timeline = Array.isArray(order.timeline) ? order.timeline : [];
  order.timeline.push({ status, at: nowISO(), note: str(note, 160), by: str(by, 40) });
  order.timeline = order.timeline.slice(-20);
  order.updated_at = nowISO();
}

async function handleAPI(req, res, url) {
  const p = url.pathname;
  const method = req.method || 'GET';
  const body = (method === 'GET' || method === 'HEAD') ? {} : await readBody(req);

  if (p === '/api/health' && method === 'GET') {
    return sendJSON(res, 200, { ok: true, service: 'balance-backend', version: 3, passwordAlgo: 'scrypt', time: nowISO() });
  }

  /* ---------- 账号 ---------- */
  if (p === '/api/login' && method === 'POST') {
    const name = str(body.name, 24);
    const pass = str(body.pass, 128);
    const acc = db.accounts[name];
    if (!acc || !verifyPassword(pass, acc.pass)) return sendJSON(res, 200, { ok: false, msg: '用户不存在或密码错误' });
    if (acc.status === 'disabled') return sendJSON(res, 200, { ok: false, code: 'account_disabled', msg: '该账号已被管理员下架，无法登录' });
    if (!isHashed(acc.pass)) { acc.pass = hashPassword(pass); acc.passwordUpdatedAt = nowISO(); }
    acc.lastLoginAt = nowISO();
    const t = issueToken(name, acc.role);
    saveDB();
    return sendJSON(res, 200, { ok: true, token: t, user: { name, role: acc.role === 'admin' ? 'admin' : 'user' } });
  }
  if (p === '/api/register' && method === 'POST') {
    const name = str(body.name, 24);
    const pass = str(body.pass, 128);
    if (!name || name.length > 24 || ['__proto__', 'prototype', 'constructor'].includes(name)) {
      return sendJSON(res, 200, { ok: false, msg: '用户名需为 1-24 位字符' });
    }
    if (pass.length < 6) return sendJSON(res, 200, { ok: false, msg: '密码至少 6 位' });
    if (db.accounts[name]) return sendJSON(res, 200, { ok: false, msg: '该用户名已存在' });
    const at = nowISO();
    db.accounts[name] = {
      name, pass: hashPassword(pass), role: 'user', status: 'active',
      createdAt: at, lastLoginAt: at, passwordUpdatedAt: at
    };
    const t = issueToken(name, 'user');
    audit(name, 'register', name, '新用户注册');
    saveDB();
    return sendJSON(res, 200, { ok: true, token: t, user: { name, role: 'user' } });
  }
  if (p === '/api/account/password' && method === 'POST') {
    // 自助改密：生产部署后应立刻替换 demo / gly 的初始口令，旧会话同步失效
    const s = requireAuth(req, res);
    if (!s) return;
    const acc = db.accounts[s.name];
    const oldPass = str(body.oldPass || body.old_password, 128);
    const newPass = str(body.newPass || body.password, 128);
    if (!acc || !verifyPassword(oldPass, acc.pass)) return sendJSON(res, 200, { ok: false, msg: '当前密码不正确' });
    if (newPass.length < 8) return sendJSON(res, 200, { ok: false, msg: '新密码至少 8 位' });
    if (newPass === oldPass) return sendJSON(res, 200, { ok: false, msg: '新密码不能与当前密码相同' });
    acc.pass = hashPassword(newPass);
    acc.passwordUpdatedAt = nowISO();
    Object.keys(db.sessions).forEach(t => { if (db.sessions[t].name === s.name && t !== s.token) delete db.sessions[t]; });
    audit(s.name, '修改密码', s.name, '自助修改密码并使该账号其他会话失效');
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }
  if (p === '/api/logout' && method === 'POST') {
    const t = getToken(req);
    if (t) delete db.sessions[t];
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }
  if (p === '/api/me' && method === 'GET') {
    const s = requireAuth(req, res);
    if (!s) return;
    return sendJSON(res, 200, { ok: true, user: { name: s.name, role: s.role } });
  }

  /* ---------- 共享状态 ---------- */
  if (p === '/api/state' && method === 'GET') {
    const s = requireAuth(req, res);
    if (!s) return;
    const isAdmin = s.role === 'admin';
    const orders = isAdmin ? db.orders : db.orders.filter(o => o.owner_name === s.name);
    const reports = isAdmin ? db.reports : db.reports.filter(r => r.reporter === s.name);
    const hidden = {};
    db.hiddenPostIds.forEach(v => postIdVariants(v).forEach(x => { hidden[x] = true; }));
    const visible = x => !rowRemoved(x) && !hidden[String(x.id)] && !hidden[String(x.rawId)] &&
      !hidden[String(x.id || '').replace(/^offline-/, '')];
    return sendJSON(res, 200, {
      ok: true,
      user: { name: s.name, role: s.role },
      posts: db.posts.filter(visible),
      hiddenPostIds: db.hiddenPostIds,
      deletedPostIds: db.deletedPostIds,
      orders,
      reports,
      accounts: isAdmin ? Object.values(db.accounts).map(publicAccount) : []
    });
  }

  /** 把浏览器已有本地数据迁移到共享后端（仅写入本人/本人发言） */
  if (p === '/api/sync' && method === 'POST') {
    const s = requireAuth(req, res);
    if (!s) return;
    let added = 0;
    const initialSeed = !db.posts.length;
    const incoming = (Array.isArray(body.posts) ? body.posts : [])
      .concat(Array.isArray(body.sportPosts) ? body.sportPosts : []);
    incoming.forEach(r => {
      if (!r || typeof r !== 'object' || rowRemoved(r)) return;
      if (!initialSeed && r.author && r.author !== s.name && s.role !== 'admin') return;
      if (!db.posts.some(x => String(x.id) === String(r.id) || (x.title && x.title === r.title && x.author === r.author))) {
        db.posts.unshift(normalizeRow(r));
        added++;
      }
    });
    const orders = Array.isArray(body.orders) ? body.orders : [];
    orders.forEach(o => {
      if (!o || !o.order_no) return;
      if (o.owner_name && o.owner_name !== s.name && s.role !== 'admin') return;
      if (!db.orders.some(x => String(x.order_no) === String(o.order_no))) {
        const row = Object.assign({}, o, { owner_name: o.owner_name || s.name });
        if (!Array.isArray(row.timeline)) row.timeline = [{ status: row.status || 'paid', at: nowISO(), note: '历史订单导入' }];
        db.orders.unshift(row);
        added++;
      }
    });
    const reports = Array.isArray(body.reports) ? body.reports : [];
    reports.forEach(r => {
      if (!r || !r.id) return;
      if (r.reporter && r.reporter !== s.name && s.role !== 'admin') return;
      if (!db.reports.some(x => String(x.id) === String(r.id))) {
        const row = Object.assign({}, r, { reporter: r.reporter || s.name });
        if (!Array.isArray(row.history)) row.history = [{ status: row.status || 'pending', at: row.at || nowISO(), note: '历史举报导入' }];
        db.reports.unshift(row);
        added++;
      }
    });
    db.posts = db.posts.slice(0, 500);
    db.orders = db.orders.slice(0, 1000);
    db.reports = db.reports.slice(0, 500);
    saveDB();
    return sendJSON(res, 200, { ok: true, added });
  }

  /* ---------- 社区发言 ---------- */
  if (p === '/api/posts' && method === 'POST') {
    const s = requireAuth(req, res);
    if (!s) return;
    const list = postList();
    const action = str(body.action, 20);
    const post = body.post || {};
    if (action === 'add' || action === 'update') {
      const row = normalizeRow(post, body.board);
      if (rowRemoved(row)) return sendJSON(res, 200, { ok: false, code: 'post_removed', msg: '该发言已被管理员处置，无法恢复' });
      if (!row.author) row.author = s.name;
      if (row.author !== s.name && s.role !== 'admin') return sendJSON(res, 403, { ok: false, msg: '无权修改他人发言' });
      const i = list.findIndex(x => String(x.id) === String(row.id));
      if (i >= 0) list[i] = Object.assign({}, list[i], row);
      else if (action === 'add') list.unshift(row);
      else return sendJSON(res, 200, { ok: false, code: 'not_found', msg: '发言不存在或已被删除' });
      saveDB();
      return sendJSON(res, 200, { ok: true, post: row });
    }
    if (action === 'delete' || action === 'hide') {
      const id = String(body.postId || post.id || '');
      const ids = postIdVariants(id);
      const found = list.find(x => ids.indexOf(String(x.id)) >= 0 ||
        postIdVariants(x.id).concat(postIdVariants(x.rawId)).some(v => ids.indexOf(v) >= 0));
      if (!found) return sendJSON(res, 200, { ok: false, msg: '发言不存在' });
      if (found.author !== s.name && s.role !== 'admin') return sendJSON(res, 403, { ok: false, msg: '无权删除他人发言' });
      if (action === 'hide') addHiddenIds(found);
      else {
        const idx = list.indexOf(found);
        if (idx >= 0) list.splice(idx, 1);
        tombstonePost(found);
      }
      saveDB();
      return sendJSON(res, 200, { ok: true });
    }
    return sendJSON(res, 400, { ok: false, msg: '不支持的发言操作' });
  }

  /* ---------- 订单 ---------- */
  if (p === '/api/orders' && method === 'POST') {
    const s = requireAuth(req, res);
    if (!s) return;
    const action = str(body.action, 20);
    const order = body.order || {};
    if (!order.order_no) return sendJSON(res, 400, { ok: false, msg: '缺少订单号' });
    if (action === 'create') {
      if (findOrder(order.order_no)) return sendJSON(res, 200, { ok: true });
      const row = Object.assign({ created_at: nowISO() }, order, { owner_name: order.owner_name || s.name });
      if (!Array.isArray(row.timeline)) row.timeline = [{ status: row.status || 'paid', at: nowISO(), note: '用户下单并支付', by: s.name }];
      db.orders.unshift(row);
      db.orders = db.orders.slice(0, 1000);
      saveDB();
      return sendJSON(res, 200, { ok: true, order: row });
    }
    if (action === 'update') {
      const found = findOrder(order.order_no);
      if (!found) return sendJSON(res, 200, { ok: false, msg: '订单不存在' });
      if (found.owner_name !== s.name && s.role !== 'admin') return sendJSON(res, 403, { ok: false, msg: '无权修改他人订单' });
      Object.assign(found, {
        status: order.status != null ? order.status : found.status,
        shipping: order.shipping || found.shipping
      });
      saveDB();
      return sendJSON(res, 200, { ok: true, order: found });
    }
    return sendJSON(res, 400, { ok: false, msg: '不支持的订单操作' });
  }

  /* ---------- 举报 ---------- */
  if (p === '/api/reports' && method === 'POST') {
    const s = requireAuth(req, res);
    if (!s) return;
    const reason = str(body.reason, 60);
    const detail = str(body.detail, 500);
    if (!reason) return sendJSON(res, 200, { ok: false, msg: '请选择举报原因' });
    if (detail.length < 10) return sendJSON(res, 200, { ok: false, msg: '请填写至少 10 个字的具体说明，便于管理员核实' });
    if (body.confirm !== true) return sendJSON(res, 200, { ok: false, msg: '请阅读并勾选举报承诺' });
    const dup = db.reports.some(r => r.status === 'pending' && r.reporter === s.name
      && String(r.postId) === String(body.postId) && r.reason === reason);
    if (dup) return sendJSON(res, 200, { ok: false, msg: '你已举报过这篇内容，管理员正在处理' });
    const at = nowISO();
    const row = {
      id: 'r' + Date.now() + Math.random().toString(36).slice(2, 7),
      board: 'community',
      postId: String(body.postId || ''),
      rawId: String(body.rawId || body.postId || ''),
      offline: !!body.offline,
      title: str(body.title || '社区发言', 120),
      content: str(body.content, 600),
      author: str(body.author, 40),
      reason,
      tags: Array.isArray(body.tags) ? body.tags.slice(0, 8).map(t => str(t, 30)) : [],
      detail,
      evidence: str(body.evidence, 300),
      contact: str(body.contact, 80),
      reporter: s.name,
      at,
      status: 'pending',
      history: [{ status: 'pending', at, by: s.name, note: '用户提交举报' }]
    };
    db.reports.unshift(row);
    db.reports = db.reports.slice(0, 500);
    saveDB();
    return sendJSON(res, 200, { ok: true, msg: '举报已受理，管理员会在管理后台审查', report: row });
  }
  if (p === '/api/reports/mine' && method === 'GET') {
    const s = requireAuth(req, res);
    if (!s) return;
    return sendJSON(res, 200, { ok: true, reports: db.reports.filter(r => r.reporter === s.name) });
  }

  /* ---------- 管理员 ---------- */
  if (p === '/api/admin/pulse' && method === 'GET') {
    const s = requireAdmin(req, res);
    if (!s) return;
    return sendJSON(res, 200, { ok: true, stats: stats(), lastEventAt: lastEventAt(), updatedAt: nowISO() });
  }
  if (p === '/api/admin/overview' && method === 'GET') {
    const s = requireAdmin(req, res);
    if (!s) return;
    return sendJSON(res, 200, {
      ok: true,
      version: 3,
      serverTime: nowISO(),
      stats: stats(),
      recentActivity: recentActivity(16),
      updatedAt: nowISO(),
      accounts: Object.values(db.accounts).map(publicAccount),
      posts: db.posts,
      orders: db.orders,
      reports: db.reports,
      hiddenPostIds: db.hiddenPostIds,
      deletedPostIds: db.deletedPostIds,
      audit: db.audit
    });
  }
  if (p === '/api/admin/ship' && method === 'POST') {
    const s = requireAdmin(req, res);
    if (!s) return;
    const orderNo = str(body.orderNo, 60);
    const carrier = str(body.carrier, 40) || '顺丰速运';
    const trackingNo = str(body.trackingNo, 60);
    const order = findOrder(orderNo);
    if (!order) return sendJSON(res, 200, { ok: false, msg: '订单不存在' });
    if (!trackingNo) return sendJSON(res, 200, { ok: false, msg: '请填写真实运单号' });
    order.shipping = order.shipping || {};
    const t = order.shipping.tracking || {
      carrier, tracking_no: trackingNo, parcels: [{ carrier, tracking_no: trackingNo }], route: [], timeline: []
    };
    t.carrier = carrier;
    t.tracking_no = trackingNo;
    t.manual = true;
    if (Array.isArray(t.parcels) && t.parcels.length) {
      t.parcels[0].carrier = carrier;
      t.parcels[0].tracking_no = trackingNo;
    }
    if (Array.isArray(t.route)) t.route.forEach(seg => { if (seg && seg.no) { seg.no = trackingNo; if (seg.carrier) seg.carrier = carrier; } });
    order.shipping.tracking = t;
    order.shipped_at = nowISO();
    touchOrder(order, 'shipped', carrier + ' ' + trackingNo + ' · 已发货', s.name);
    audit(s.name, '发货', orderNo, carrier + ' ' + trackingNo);
    saveDB();
    return sendJSON(res, 200, { ok: true, order });
  }
  if (p === '/api/admin/order' && method === 'POST') {
    const s = requireAdmin(req, res);
    if (!s) return;
    const orderNo = str(body.orderNo, 60);
    const status = str(body.status, 20);
    const note = str(body.note, 160);
    const order = findOrder(orderNo);
    if (!order) return sendJSON(res, 200, { ok: false, msg: '订单不存在' });
    if (status !== 'completed' && status !== 'shipped') return sendJSON(res, 200, { ok: false, msg: '仅支持推进为已发货或已完成' });
    if (status === 'completed' && !((order.shipping || {}).tracking || {}).tracking_no) {
      return sendJSON(res, 200, { ok: false, msg: '请先填写运单号发货，再标记完成' });
    }
    touchOrder(order, status, note || (status === 'completed' ? '物流签收，订单完成' : '订单已发货'), s.name);
    audit(s.name, status === 'completed' ? '订单完成' : '订单发货', orderNo, note);
    saveDB();
    return sendJSON(res, 200, { ok: true, order });
  }
  if (p === '/api/admin/report' && method === 'POST') {
    const s = requireAdmin(req, res);
    if (!s) return;
    const r = db.reports.find(x => String(x.id) === String(body.reportId));
    if (!r) return sendJSON(res, 200, { ok: false, msg: '举报不存在' });
    const action = str(body.action, 20);
    const note = str(body.note, 200);
    if (action !== 'resolve' && action !== 'ignore' && note.length < 2) {
      return sendJSON(res, 200, { ok: false, msg: '请填写至少 2 个字的管理员处理说明' });
    }
    const i = findReportPost(r);
    if (action === 'delete' || action === 'hide') {
      if (i < 0) return sendJSON(res, 200, { ok: false, msg: '未找到对应发言，可能已被删除或已处置' });
      const list = postList();
      const target = list[i];
      // 同一发言可能收到多条举报，先在删除前定位Peer，避免 splice 后索引错位
      const peers = db.reports.filter(other =>
        other.id !== r.id && other.status === 'pending' && findReportPost(other) === i);
      if (action === 'delete') {
        list.splice(i, 1);
        tombstonePost(target);
      } else {
        addHiddenIds(target);
      }
      r.status = action === 'delete' ? 'deleted' : 'hidden';
      const handledAt = nowISO();
      peers.forEach(other => {
        other.status = r.status;
        other.handledAt = handledAt;
        other.handler = s.name;
        other.handleNote = '同一发言已' + (action === 'delete' ? '删除' : '下架');
        other.history = Array.isArray(other.history) ? other.history : [];
        other.history.push({ status: other.status, at: handledAt, by: s.name, note: other.handleNote });
      });
    } else if (action === 'ignore') {
      r.status = 'ignored';
    } else if (action === 'resolve') {
      r.status = 'resolved';
    } else if (action === 'disable_author') {
      const acc = db.accounts[r.author];
      if (acc && acc.name !== s.name) {
        acc.status = 'disabled';
        Object.keys(db.sessions).forEach(t => { if (db.sessions[t].name === acc.name) delete db.sessions[t]; });
        r.status = 'author_disabled';
      } else {
        return sendJSON(res, 200, { ok: false, msg: '无法下架该账号' });
      }
    } else {
      return sendJSON(res, 400, { ok: false, msg: '不支持的处理方式' });
    }
    r.handledAt = nowISO();
    r.handler = s.name;
    r.handleNote = note || '已核实，无需处置';
    r.history = Array.isArray(r.history) ? r.history : [];
    r.history.push({ status: r.status, at: r.handledAt, by: s.name, note: r.handleNote });
    audit(s.name, '处理举报', r.id, action + (note ? ' · ' + note : ''));
    saveDB();
    return sendJSON(res, 200, { ok: true, report: r, postRemoved: action === 'delete' || action === 'hide' });
  }
  if (p === '/api/admin/post' && method === 'POST') {
    const s = requireAdmin(req, res);
    if (!s) return;
    const id = String(body.postId || '');
    const ids = postIdVariants(id);
    const list = postList();
    const i = list.findIndex(x => ids.indexOf(String(x.id)) >= 0 ||
      postIdVariants(x.id).concat(postIdVariants(x.rawId)).some(v => ids.indexOf(v) >= 0));
    if (i < 0) return sendJSON(res, 200, { ok: false, msg: '发言不存在' });
    const action = str(body.action, 20);
    if (action === 'delete') { tombstonePost(list[i]); list.splice(i, 1); }
    else if (action === 'hide') addHiddenIds(list[i]);
    else return sendJSON(res, 400, { ok: false, msg: '不支持的操作' });
    audit(s.name, action === 'delete' ? '删除发言' : '下架发言', id, str(body.note, 200) || '社区');
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }
  if (p === '/api/admin/account' && method === 'POST') {
    const s = requireAdmin(req, res);
    if (!s) return;
    const name = str(body.name, 24);
    const acc = db.accounts[name];
    if (!acc) return sendJSON(res, 200, { ok: false, msg: '账号不存在' });
    if (name === s.name) return sendJSON(res, 200, { ok: false, msg: '不能操作当前登录的管理员账号' });
    const action = str(body.action, 20);
    if (action === 'disable' || action === 'enable') {
      acc.status = action === 'disable' ? 'disabled' : 'active';
      if (action === 'disable') {
        Object.keys(db.sessions).forEach(t => { if (db.sessions[t].name === name) delete db.sessions[t]; });
      }
      audit(s.name, action === 'disable' ? '下架账号' : '恢复账号', name, str(body.note, 200) || ('账号状态=' + acc.status));
    } else if (action === 'reset_password') {
      const newPass = str(body.pass, 128);
      if (newPass.length < 6) return sendJSON(res, 200, { ok: false, msg: '新密码至少 6 位' });
      acc.pass = hashPassword(newPass);
      acc.passwordUpdatedAt = nowISO();
      Object.keys(db.sessions).forEach(t => { if (db.sessions[t].name === name) delete db.sessions[t]; });
      audit(s.name, '重置密码', name, '已重新加密存储并使该账号旧会话失效');
    } else if (action === 'delete') {
      delete db.accounts[name];
      Object.keys(db.sessions).forEach(t => { if (db.sessions[t].name === name) delete db.sessions[t]; });
      if (body.removePosts) {
        db.posts.filter(p => p.author === name).forEach(tombstonePost);
        db.posts = db.posts.filter(p => p.author !== name);
      }
      audit(s.name, '删除账号', name, body.removePosts ? '同时删除其发言' : '保留其发言');
    } else {
      return sendJSON(res, 400, { ok: false, msg: '不支持的账号操作' });
    }
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  return sendJSON(res, 404, { ok: false, msg: '接口不存在' });
}

/** 历史废弃静态资源（AI 真人图与旧管理兼容脚本），启动时清理并持续返回 404 */
const OBSOLETE_STATIC = [
  'assets/images/sport/morning-run.jpg',
  'assets/images/sport/cycling.jpg',
  'assets/images/sport/yoga-stretch.jpg',
  'assets/images/sport/strength.jpg',
  'assets/js/moderation.js',
  'assets/js/demo-account.js'
];
function isObsoleteStatic(safeRel) {
  const rel = String(safeRel || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  return OBSOLETE_STATIC.indexOf(rel) >= 0 || rel.indexOf('assets/images/sport/') === 0;
}
function cleanupObsoleteStatic() {
  let removed = 0;
  OBSOLETE_STATIC.forEach(rel => {
    try {
      const f = path.join(ROOT, rel);
      if (fs.existsSync(f) && fs.statSync(f).isFile()) { fs.unlinkSync(f); removed++; }
    } catch (e) {}
  });
  try {
    const dir = path.join(ROOT, 'assets/images/sport');
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      fs.readdirSync(dir).forEach(name => {
        const f = path.join(dir, name);
        try { if (fs.statSync(f).isFile()) { fs.unlinkSync(f); removed++; } } catch (e) {}
      });
      try { fs.rmdirSync(dir); } catch (e) {}
    }
  } catch (e) {}
  if (removed) console.log('[balance] 已清理废弃静态资源 ' + removed + ' 个');
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const safe = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
  if (isObsoleteStatic(safe)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Not found');
    return;
  }
  let file = path.join(ROOT, safe);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(file).toLowerCase();
  const buf = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Content-Length': buf.length
  });
  res.end(buf);
}

cleanupObsoleteStatic();
loadDB();
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.indexOf('/api/') === 0) {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type,x-balance-token,Authorization',
          'Access-Control-Max-Age': '600'
        });
        return res.end();
      }
      return await handleAPI(req, res, url);
    }
    return serveStatic(req, res, url);
  } catch (err) {
    console.error('[balance] 请求错误：', err && err.message);
    if (!res.headersSent) sendJSON(res, 500, { ok: false, msg: err && err.message || '服务错误' });
  }
});
server.listen(PORT, '0.0.0.0', () => {
  console.log('[balance] 服务已启动，端口 ' + PORT);
  if (!BOOTSTRAP_ENV) {
    console.warn('[balance] 安全提示：未设置 BOOTSTRAP_PASSWORD，内置账号已使用一次性强随机口令；请按上方输出登录后立即自助改密。');
  }
});
