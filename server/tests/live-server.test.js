/** 根 server.js（线上实际入口）的登录链路加固回归 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const TEST_BOOTSTRAP = 'BalanceTest!2026#Only';
let child = null;
let base = '';
let dataDir = '';

async function start() {
  if (child) return;
  const port = 34000 + Math.floor(Math.random() * 1000);
  base = 'http://127.0.0.1:' + port;
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balance-live-'));
  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      BALANCE_DATA_DIR: dataDir,
      BOOTSTRAP_PASSWORD: TEST_BOOTSTRAP
    }),
    stdio: 'ignore'
  });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(base + '/api/health');
      if (r.ok) return;
    } catch (e) {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('live server did not start');
}

after(() => {
  if (child) child.kill();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

test('OPTIONS 预检返回 204 且放行自定义令牌头', async () => {
  await start();
  const r = await fetch(base + '/api/login', { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.match(r.headers.get('access-control-allow-headers') || '', /x-balance-token/);
});

test('表单编码简单请求可完成登录（避开预检限制）', async () => {
  await start();
  const r = await fetch(base + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: 'name=demo&pass=' + encodeURIComponent(TEST_BOOTSTRAP)
  });
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.ok, true);
  assert.ok(data.token && data.token.length >= 32);
  assert.equal(data.user.name, 'demo');
});

test('历史弱口令 123456 已失效，demo / gly 初始口令由 BOOTSTRAP_PASSWORD 提供', async () => {
  await start();
  for (const name of ['demo', 'gly']) {
    const weak = await fetch(base + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, pass: '123456' })
    });
    assert.equal((await weak.json()).ok, false, name + ' 不应接受历史弱口令');
  }
  const admin = await fetch(base + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'gly', pass: TEST_BOOTSTRAP })
  });
  const adminData = await admin.json();
  assert.equal(adminData.ok, true);
  assert.equal(adminData.user.role, 'admin');
});

test('BOOTSTRAP_PASSWORD 弱于 8 位时拒绝启动', () => {
  const r = spawnSync(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { BOOTSTRAP_PASSWORD: 'short' }),
    encoding: 'utf8'
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /至少 8 位/);
});

test('自助改密校验旧口令并以 scrypt 重新加密，旧口令立即失效', async () => {
  await start();
  const name = 'pwdtest_' + Date.now().toString(36);
  const reg = await fetch(base + '/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, pass: 'old-password-1' })
  });
  const regData = await reg.json();
  assert.equal(regData.ok, true);

  const bad = await fetch(base + '/api/account/password', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-balance-token': regData.token },
    body: JSON.stringify({ oldPass: 'wrong-pass', newPass: 'new-password-2' })
  });
  assert.equal((await bad.json()).ok, false);

  const weak = await fetch(base + '/api/account/password', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-balance-token': regData.token },
    body: JSON.stringify({ oldPass: 'old-password-1', newPass: '123' })
  });
  assert.equal((await weak.json()).ok, false);

  const ok = await fetch(base + '/api/account/password', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-balance-token': regData.token },
    body: JSON.stringify({ oldPass: 'old-password-1', newPass: 'new-password-2' })
  });
  assert.equal((await ok.json()).ok, true);

  const oldLogin = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, pass: 'old-password-1' })
  });
  assert.equal((await oldLogin.json()).ok, false);

  const newLogin = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, pass: 'new-password-2' })
  });
  const newData = await newLogin.json();
  assert.equal(newData.ok, true);
  assert.equal(newData.user.name, name);
});
