'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword, passwordStrength } = require('../src/security/password');
const { issueToken, verifyToken, decodeTokenUnsafe } = require('../src/security/token');
const { generateSecret, loadOrCreateSecret } = require('../src/security/secret');
const { tempDir } = require('./helpers');
const fs = require('node:fs');
const path = require('node:path');

const SECRET = 'x'.repeat(64);

test('密码哈希：正确密码可验证，错误密码不可验证', () => {
  const hash = hashPassword('correct-horse-123');
  assert.equal(verifyPassword('correct-horse-123', hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);
});

test('密码哈希：同一密码两次哈希结果不同（加盐）', () => {
  const a = hashPassword('same-password-1');
  const b = hashPassword('same-password-1');
  assert.notEqual(a, b);
  assert.equal(verifyPassword('same-password-1', a), true);
  assert.equal(verifyPassword('same-password-1', b), true);
});

test('密码哈希：拒绝过短密码', () => {
  assert.throws(() => hashPassword('short'), /至少/);
});

test('密码强度：随长度与字符种类提升', () => {
  assert.ok(passwordStrength('abc').score < passwordStrength('Abc123!@#long').score);
  assert.equal(passwordStrength('Abc123!@#long').label, '很强');
});

test('token：签发与验证往返成功', () => {
  const token = issueToken({ sub: 'u1', username: 'alice' }, SECRET, { ttlSeconds: 3600 });
  const payload = verifyToken(token, SECRET);
  assert.equal(payload.sub, 'u1');
  assert.equal(payload.username, 'alice');
  assert.ok(payload.exp > payload.iat);
});

test('token：篡改签名会被拒绝', () => {
  const token = issueToken({ sub: 'u1' }, SECRET);
  const parts = token.split('.');
  parts[2] = parts[2].slice(0, -2) + 'xx';
  const bad = parts.join('.');
  assert.throws(() => verifyToken(bad, SECRET), /签名无效/);
});

test('token：过期令牌被拒绝', () => {
  const token = issueToken({ sub: 'u1' }, SECRET, { ttlSeconds: 1, now: 1000 });
  assert.throws(() => verifyToken(token, SECRET, { now: 2000 }), /过期/);
});

test('token：错误密钥无法验证', () => {
  const token = issueToken({ sub: 'u1' }, SECRET);
  assert.throws(() => verifyToken(token, 'y'.repeat(64)), /签名无效/);
});

test('token：decodeTokenUnsafe 不校验签名', () => {
  const token = issueToken({ sub: 'u1', role: 'admin' }, SECRET);
  const payload = decodeTokenUnsafe(token);
  assert.equal(payload.sub, 'u1');
  assert.equal(payload.role, 'admin');
});

test('secret：环境变量优先，否则创建文件', () => {
  assert.equal(loadOrCreateSecret('/tmp', 'env-secret'), 'env-secret');
  const dir = tempDir('balance-secret-');
  const a = loadOrCreateSecret(dir);
  const b = loadOrCreateSecret(dir);
  assert.equal(a, b);
  assert.ok(a.length >= 64);
  assert.ok(fs.existsSync(path.join(dir, '.secret')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('secret：generateSecret 长度可配置', () => {
  assert.equal(generateSecret(16).length, 32);
  assert.equal(generateSecret(32).length, 64);
});
