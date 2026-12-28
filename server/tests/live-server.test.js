/** 根 server.js（线上实际入口）的登录链路加固回归 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
let child = null;
let base = '';

async function start() {
  if (child) return;
  const port = 34000 + Math.floor(Math.random() * 1000);
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { PORT: String(port) }),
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

after(() => { if (child) child.kill(); });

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
    body: 'name=demo&pass=123456'
  });
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.ok, true);
  assert.ok(data.token && data.token.length >= 32);
  assert.equal(data.user.name, 'demo');
});
